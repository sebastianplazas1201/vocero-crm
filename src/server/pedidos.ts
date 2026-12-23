import { and, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { readMediaFile, saveMediaFile } from "@/server/whatsapp/media";
import { sendMediaMessage } from "@/server/inbox/send";
import { upsertFicha } from "@/server/bot/ficha";
import { notaDelSistema, pasarACliente } from "@/server/marcas-agente";
import { pesos, renderFactura } from "@/server/factura";
import { personasDeLineas } from "@/server/exportar-pedidos";
import { abonoOriginal, siguienteAbonoInicial, TOCA_LA_IMAGEN, type Satisfaccion } from "@/lib/encuesta";
import { cerrarPedido, enviarConfirmacionFinal, imagenFinal, negocioDeFactura, type ResultadoEncuesta } from "@/server/encuesta";
import { diaBogota, fechaDeEntrega } from "@/server/excel-pedidos";
import { esNumeroDePrueba } from "@/server/numero-de-prueba";

/**
 * Pedidos confirmados. Cada uno guarda su resumen en imagen y queda con el
 * contacto (se ve en la bandeja y en el pipeline). El monto del trato pasa a
 * ser la suma de sus pedidos.
 */

export const datosPedidoSchema = z.object({
  cliente: z.string().trim().min(1).max(80),
  lineas: z.string().trim().min(1).max(1500),
  fechaEntrega: z.string().trim().max(60).optional(),
  entrega: z.string().trim().max(240).optional(),
  total: z.coerce.number().int().min(0).max(100_000_000),
  abono: z.coerce.number().int().min(0).max(100_000_000),
});
export type DatosPedido = z.infer<typeof datosPedidoSchema>;

/** Editar: los mismos datos y, si viene, la lista completa de OTROS clientes ligados. */
export const edicionPedidoSchema = datosPedidoSchema.extend({
  otrosContactos: z.array(z.string().min(1).max(64)).max(5).optional(),
});

export type ContactoDePedido = { id: string; nombre: string | null; telefono: string | null; principal: boolean };

export type PedidoDto = {
  id: string;
  numero: string;
  cliente: string;
  lineas: string[];
  fechaEntrega: string | null;
  entrega: string | null;
  total: number;
  abono: number;
  enviado: boolean;
  createdAt: string;
  imagenUrl: string;
  /** La confirmación final («N.º …-F»), cuando ya no debe nada. */
  finalUrl: string | null;
  /** Ya no debe nada: se puede marcar como entregado y enviar la encuesta. */
  pagado: boolean;
  entregado: boolean;
  /** La fecha de entrega todavía no llega. */
  entregaFutura: boolean;
  encuestaAt: string | null;
  satisfaccion: Satisfaccion | null;
  comentario: string | null;
  /** Primero quien hizo el pedido; después los ligados. */
  contactos: ContactoDePedido[];
};

export class PedidoError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

function aDto(p: typeof schema.pedido.$inferSelect, contactos: ContactoDePedido[] = []): PedidoDto {
  const entrega = fechaDeEntrega(p.fechaEntrega, p.createdAt);
  return {
    pagado: p.total > 0 && p.abono >= p.total,
    entregado: p.entregadoAt !== null,
    entregaFutura: entrega !== null && entrega.getTime() > diaBogota(new Date()).getTime(),
    encuestaAt: p.encuestaAt?.toISOString() ?? null,
    satisfaccion: p.satisfaccion,
    comentario: p.satisfaccionComentario,
    id: p.id,
    numero: p.numero,
    cliente: p.cliente,
    lineas: p.lineas,
    fechaEntrega: p.fechaEntrega,
    entrega: p.entrega,
    total: p.total,
    abono: p.abono,
    enviado: p.enviadoAt !== null,
    createdAt: p.createdAt.toISOString(),
    // La imagen cambia al editar y el navegador la guarda un día.
    imagenUrl: `/api/pedidos/${p.id}/imagen?v=${p.imagenId}`,
    finalUrl: p.total > 0 && p.abono >= p.total ? `/api/pedidos/${p.id}/imagen?final=1&v=${p.imagenId}-${p.abonoInicial ?? 0}` : null,
    contactos,
  };
}

async function contactosDe(
  organizationId: string,
  pedidos: readonly { id: string; contactId: string }[]
): Promise<Map<string, ContactoDePedido[]>> {
  const salida = new Map<string, ContactoDePedido[]>();
  if (!pedidos.length) return salida;
  const db = getDb();
  const ligados = await db
    .select({ pedidoId: schema.pedidoContacto.pedidoId, contactId: schema.pedidoContacto.contactId })
    .from(schema.pedidoContacto)
    .where(scoped(schema.pedidoContacto.organizationId, organizationId, inArray(schema.pedidoContacto.pedidoId, pedidos.map((p) => p.id))))
    .orderBy(schema.pedidoContacto.createdAt);
  const ids = [...new Set([...pedidos.map((p) => p.contactId), ...ligados.map((l) => l.contactId)])];
  const personas = await db
    .select({ id: schema.contact.id, nombre: schema.contact.name, telefono: schema.contact.phone })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, inArray(schema.contact.id, ids)));
  const porId = new Map(personas.map((c) => [c.id, c]));
  for (const p of pedidos) {
    const orden = [p.contactId, ...ligados.filter((l) => l.pedidoId === p.id && l.contactId !== p.contactId).map((l) => l.contactId)];
    salida.set(
      p.id,
      orden.flatMap((id, i) => {
        const c = porId.get(id);
        return c ? [{ ...c, principal: i === 0 }] : [];
      })
    );
  }
  return salida;
}

export async function listarPedidos(organizationId: string, contactId: string): Promise<PedidoDto[]> {
  const db = getDb();
  const ligados = db
    .select({ id: schema.pedidoContacto.pedidoId })
    .from(schema.pedidoContacto)
    .where(scoped(schema.pedidoContacto.organizationId, organizationId, eq(schema.pedidoContacto.contactId, contactId)));
  const filas = await db
    .select()
    .from(schema.pedido)
    .where(
      scoped(
        schema.pedido.organizationId,
        organizationId,
        or(eq(schema.pedido.contactId, contactId), inArray(schema.pedido.id, ligados))
      )
    )
    .orderBy(desc(schema.pedido.createdAt));
  const contactos = await contactosDe(organizationId, filas);
  return filas.map((f) => aDto(f, contactos.get(f.id)));
}

export async function imagenDePedido(organizationId: string, pedidoId: string, final = false): Promise<Buffer | null> {
  const [p] = await getDb()
    .select()
    .from(schema.pedido)
    .where(scoped(schema.pedido.organizationId, organizationId, eq(schema.pedido.id, pedidoId)))
    .limit(1);
  if (!p) return null;
  if (final) return p.total > 0 && p.abono >= p.total ? imagenFinal(p) : null;
  return readMediaFile(organizationId, p.imagenId).catch(() => null);
}

function textoDeConfirmacion(cliente: string, fechaEntrega: string | null, saldo: number): string {
  const nombre = cliente.split(/\s+/)[0];
  return (
    `Listo, ${nombre}. Recibimos tu abono y tu pedido quedó confirmado.` +
    (fechaEntrega ? ` Te esperamos el ${fechaEntrega}.` : "") +
    (saldo > 0 ? ` El saldo de ${pesos(saldo)} lo pagas al recibir.` : "") +
    ` Gracias por elegirnos.\n\n${TOCA_LA_IMAGEN}`
  );
}

/**
 * Reenvía la confirmación de un pedido que no salió (p. ej. la ventana de 24 h
 * estaba cerrada). Se usa cuando el cliente ya respondió a la plantilla.
 */
export async function enviarPedido(organizationId: string, pedidoId: string, aConversacion?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = getDb();
  const [p] = await db
    .select()
    .from(schema.pedido)
    .where(scoped(schema.pedido.organizationId, organizationId, eq(schema.pedido.id, pedidoId)))
    .limit(1);
  if (!p) return { ok: false, error: "Pedido no encontrado" };
  let conversationId = p.conversationId;
  let saludo = p.cliente;
  if (aConversacion && aConversacion !== p.conversationId) {
    // Solo a alguien del pedido: nunca a un chat cualquiera.
    const [conv] = await db
      .select({ id: schema.conversation.id, contactId: schema.conversation.contactId })
      .from(schema.conversation)
      .where(scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.id, aConversacion)))
      .limit(1);
    const quien = (await contactosDe(organizationId, [p])).get(p.id)?.find((c) => c.id === conv?.contactId);
    if (!conv || !quien) return { ok: false, error: "Ese chat no es de un cliente de este pedido" };
    conversationId = conv.id;
    if (!quien.principal) saludo = quien.nombre?.trim() || p.cliente;
  }
  if (!conversationId) return { ok: false, error: "El pedido no tiene conversación de WhatsApp" };
  if (p.total > 0 && p.abono >= p.total) {
    // Ya pagó todo: la que vale es la confirmación final.
    try {
      await enviarConfirmacionFinal(p, conversationId);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "No se pudo enviar por WhatsApp" };
    }
    await db.update(schema.pedido).set({ enviadoAt: new Date() }).where(eq(schema.pedido.id, p.id));
    return { ok: true };
  }
  const png = await readMediaFile(organizationId, p.imagenId).catch(() => null);
  if (!png) return { ok: false, error: "No se encontró la imagen del pedido" };
  try {
    await sendMediaMessage({
      conversationId,
      organizationId,
      file: { data: png, mimeType: "image/png", fileName: `pedido-${p.numero}.png` },
      caption: textoDeConfirmacion(saludo, p.fechaEntrega, Math.max(0, p.total - p.abono)),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "No se pudo enviar por WhatsApp" };
  }
  await db.update(schema.pedido).set({ enviadoAt: new Date() }).where(eq(schema.pedido.id, p.id));
  return { ok: true };
}

/** Entregado y encuesta: al chat abierto si es de alguien del pedido; si no, al de quien lo hizo. */
export async function cerrarPedidoDeContacto(
  organizationId: string,
  pedidoId: string,
  input: { conversationId?: string; enviar: boolean }
): Promise<ResultadoEncuesta> {
  const db = getDb();
  const [p] = await db
    .select()
    .from(schema.pedido)
    .where(scoped(schema.pedido.organizationId, organizationId, eq(schema.pedido.id, pedidoId)))
    .limit(1);
  if (!p) return { ok: false, status: 404, error: "Pedido no encontrado" };
  let conversationId = p.conversationId ?? (await ultimaConversacion(organizationId, p.contactId));
  if (input.conversationId && input.conversationId !== conversationId) {
    const [conv] = await db
      .select({ contactId: schema.conversation.contactId })
      .from(schema.conversation)
      .where(scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.id, input.conversationId)))
      .limit(1);
    const suyo = (await contactosDe(organizationId, [p])).get(p.id)?.some((c) => c.id === conv?.contactId);
    if (!suyo) return { ok: false, status: 409, error: "Ese chat no es de un cliente de este pedido" };
    conversationId = input.conversationId;
  }
  return cerrarPedido({ organizationId, pedidoId, conversationId, enviar: input.enviar });
}

/** El monto del trato en el pipeline = suma de los pedidos del contacto. */
async function actualizarMonto(organizationId: string, contactId: string) {
  const db = getDb();
  const pedidos = await db
    .select({ total: schema.pedido.total })
    .from(schema.pedido)
    .where(scoped(schema.pedido.organizationId, organizationId, eq(schema.pedido.contactId, contactId)));
  const [c] = await db
    .select({ telefono: schema.contact.phone })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  const suma = esNumeroDePrueba(c?.telefono) ? 0 : pedidos.reduce((s, p) => s + p.total, 0);
  await db
    .update(schema.lead)
    .set({ amountCents: suma * 100, updatedAt: new Date() })
    .where(and(eq(schema.lead.organizationId, organizationId), eq(schema.lead.contactId, contactId)));
}

const lineasDeTexto = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 14);

async function dibujar(organizationId: string, d: DatosPedido, numero: string, emitida: Date) {
  const lineas = lineasDeTexto(d.lineas);
  const png = await renderFactura({
    negocio: await negocioDeFactura(organizationId),
    numero,
    emitida: emitida.toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Bogota" }),
    cliente: d.cliente,
    lineas,
    fechaEntrega: d.fechaEntrega,
    entrega: d.entrega,
    total: d.total,
    abono: d.abono,
  });
  const imagenId = newId("imagenPedido");
  await saveMediaFile(organizationId, imagenId, png, "image/png");
  return { lineas, png, imagenId };
}

/** Qué cambió, para la nota del chat. */
export function resumenDeCambios(
  antes: { lineas: string[]; total: number; abono: number; fechaEntrega: string | null; entrega: string | null },
  despues: { lineas: string[]; total: number; abono: number; fechaEntrega: string | null; entrega: string | null }
): string {
  const cambios: string[] = [];
  if (antes.lineas.join("\n") !== despues.lineas.join("\n")) {
    cambios.push(antes.lineas[0] !== despues.lineas[0] ? `${antes.lineas[0]} → ${despues.lineas[0]}` : "platos");
  }
  if (antes.total !== despues.total) cambios.push(`total ${pesos(antes.total)} → ${pesos(despues.total)}`);
  if (antes.abono !== despues.abono) cambios.push(`abono ${pesos(antes.abono)} → ${pesos(despues.abono)}`);
  if (antes.fechaEntrega !== despues.fechaEntrega) cambios.push(`fecha: ${despues.fechaEntrega ?? "sin fecha"}`);
  if (antes.entrega !== despues.entrega) cambios.push(`entrega: ${despues.entrega ?? "sin dato"}`);
  return cambios.join(" · ");
}

/**
 * Edita un pedido y los clientes ligados. Conserva el número. Si cambia algo de
 * lo que dice la confirmación, rehace la imagen y lo deja como NO enviado: la
 * que tiene el cliente ya no es la vigente. Terminar de pagar NO la cambia: eso
 * va en la confirmación final. No le escribe a nadie.
 */
export async function editarPedido(
  organizationId: string,
  pedidoId: string,
  input: z.infer<typeof edicionPedidoSchema>
): Promise<PedidoDto> {
  const { otrosContactos, ...d } = input;
  const db = getDb();
  const [antes] = await db
    .select()
    .from(schema.pedido)
    .where(scoped(schema.pedido.organizationId, organizationId, eq(schema.pedido.id, pedidoId)))
    .limit(1);
  if (!antes) throw new PedidoError(404, "not_found", "Pedido no encontrado");
  const otros = otrosContactos ? [...new Set(otrosContactos)].filter((id) => id !== antes.contactId) : null;
  if (otros?.length) {
    const validos = await db
      .select({ id: schema.contact.id })
      .from(schema.contact)
      .where(scoped(schema.contact.organizationId, organizationId, inArray(schema.contact.id, otros)));
    if (validos.length !== otros.length) throw new PedidoError(422, "invalid", "Uno de los clientes no existe");
  }
  const previos = (await contactosDe(organizationId, [antes])).get(antes.id) ?? [];

  const lineas = lineasDeTexto(d.lineas);
  const nuevo = {
    cliente: d.cliente,
    lineas,
    fechaEntrega: d.fechaEntrega || null,
    entrega: d.entrega || null,
    total: d.total,
    abono: d.abono,
    abonoInicial: siguienteAbonoInicial(antes, d),
  };
  const cambios = resumenDeCambios(antes, nuevo);
  // Lo que se ve en la confirmación original, antes y después.
  const cambioConfirmacion =
    antes.cliente !== d.cliente ||
    resumenDeCambios({ ...antes, abono: abonoOriginal(antes) }, { ...nuevo, abono: abonoOriginal(nuevo) }) !== "";
  const imagenId = cambioConfirmacion
    ? (await dibujar(organizationId, { ...d, abono: abonoOriginal(nuevo) }, antes.numero, antes.createdAt)).imagenId
    : antes.imagenId;
  const fila = await db.transaction(async (tx) => {
    const [f] = await tx
      .update(schema.pedido)
      .set({ ...nuevo, imagenId, ...(cambioConfirmacion ? { enviadoAt: null } : {}) })
      .where(eq(schema.pedido.id, antes.id))
      .returning();
    if (otros) {
      await tx.delete(schema.pedidoContacto).where(eq(schema.pedidoContacto.pedidoId, antes.id));
      if (otros.length) {
        await tx.insert(schema.pedidoContacto).values(otros.map((contactId) => ({ pedidoId: antes.id, contactId, organizationId })));
      }
    }
    return f!;
  });

  await actualizarMonto(organizationId, antes.contactId);
  const saldo = Math.max(0, d.total - d.abono);
  await upsertFicha({
    organizationId,
    contactId: antes.contactId,
    ficha: {
      pedido_numero: antes.numero,
      pedido_total: d.total,
      pedido_abono: d.abono,
      pedido_saldo: saldo,
      ...(personasDeLineas(lineas) ? { pedido_personas: personasDeLineas(lineas) } : {}),
    },
  });

  const contactos = (await contactosDe(organizationId, [fila])).get(fila.id) ?? [];
  const nombres = contactos.map((c) => c.nombre ?? c.telefono ?? "sin nombre").join(" y ");
  const nuevos = contactos.filter((c) => !previos.some((x) => x.id === c.id));
  if (cambios || nuevos.length) {
    const nota = `✏️ Pedido ${antes.numero} actualizado${cambios ? ` · ${cambios}` : ""} · saldo ${pesos(saldo)}${contactos.length > 1 ? ` · clientes: ${nombres}` : ""}`;
    for (const c of contactos) {
      const conversationId = c.principal ? antes.conversationId : await ultimaConversacion(organizationId, c.id);
      if (conversationId) await notaDelSistema(organizationId, conversationId, nota).catch(() => {});
    }
  }
  return aDto(fila, contactos);
}

async function ultimaConversacion(organizationId: string, contactId: string): Promise<string | null> {
  const [conv] = await getDb()
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.contactId, contactId)))
    .orderBy(desc(schema.conversation.lastMessageAt))
    .limit(1);
  return conv?.id ?? null;
}

/**
 * Crea el pedido, guarda su imagen y, si se pide y hay conversación de
 * WhatsApp, se la envía al cliente con la confirmación.
 */
export async function crearPedido(input: {
  organizationId: string;
  contactId: string;
  conversationId?: string | null;
  datos: DatosPedido;
  enviar: boolean;
}): Promise<{ pedido: PedidoDto; envioError: string | null }> {
  const { organizationId, contactId, datos: d } = input;
  const db = getDb();

  const [contacto] = await db
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  if (!contacto) throw new PedidoError(404, "not_found", "Contacto no encontrado");

  const conversationId = input.conversationId ?? (await ultimaConversacion(organizationId, contactId));

  const ahora = new Date();
  const numero = ahora.getTime().toString(36).slice(-6).toUpperCase();
  const { lineas, png, imagenId } = await dibujar(organizationId, d, numero, ahora);
  const [fila] = await db
    .insert(schema.pedido)
    .values({
      id: newId("pedido"),
      organizationId,
      contactId,
      conversationId,
      numero,
      cliente: d.cliente,
      lineas,
      fechaEntrega: d.fechaEntrega || null,
      entrega: d.entrega || null,
      total: d.total,
      abono: d.abono,
      imagenId,
    })
    .returning();
  const pedido = fila!;
  const saldo = Math.max(0, d.total - d.abono);

  let envioError: string | null = null;
  if (input.enviar && conversationId) {
    const caption = textoDeConfirmacion(d.cliente, d.fechaEntrega || null, saldo);
    try {
      await sendMediaMessage({
        conversationId,
        organizationId,
        file: { data: png, mimeType: "image/png", fileName: `pedido-${numero}.png` },
        caption,
      });
      await db.update(schema.pedido).set({ enviadoAt: new Date() }).where(eq(schema.pedido.id, pedido.id));
      pedido.enviadoAt = new Date();
    } catch (err) {
      envioError = err instanceof Error ? err.message : "No se pudo enviar por WhatsApp";
    }
  } else if (input.enviar) {
    envioError = "El contacto no tiene conversación de WhatsApp: el pedido quedó guardado sin enviar";
  }

  await actualizarMonto(organizationId, contactId);
  await upsertFicha({
    organizationId,
    contactId,
    ficha: { pedido_estado: "confirmado", pedido_numero: numero, pedido_total: d.total, pedido_abono: d.abono, pedido_saldo: saldo },
  });
  if (conversationId) {
    await pasarACliente(organizationId, conversationId, "dueno");
    await notaDelSistema(
      organizationId,
      conversationId,
      `✅ Pedido ${numero} confirmado · abono ${pesos(d.abono)} · saldo ${pesos(saldo)}${pedido.enviadoAt ? " · enviado al cliente" : ""}`
    );
  } else {
    await moverContactoACliente(organizationId, contactId);
  }
  return { pedido: aDto(pedido, (await contactosDe(organizationId, [pedido])).get(pedido.id)), envioError };
}

/** Sin conversación: mueve directo el lead del contacto a «Cliente». */
async function moverContactoACliente(organizationId: string, contactId: string) {
  const db = getDb();
  const [lead] = await db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(scoped(schema.lead.organizationId, organizationId, eq(schema.lead.contactId, contactId)))
    .limit(1);
  if (!lead) return;
  const etapas = await db
    .select({ id: schema.pipelineStage.id, name: schema.pipelineStage.name, kind: schema.pipelineStage.kind })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, organizationId));
  const destino =
    etapas.find((e) => e.name.trim().toLowerCase() === "cliente") ?? etapas.find((e) => e.kind === "won");
  if (!destino) return;
  const { moveLeadToStage } = await import("@/server/leads/stage-history");
  await moveLeadToStage({ organizationId, leadId: lead.id, toStageId: destino.id, source: "dueno", extra: { lastActivityAt: new Date() } });
}

export async function borrarPedido(organizationId: string, pedidoId: string): Promise<void> {
  const db = getDb();
  const [p] = await db
    .select({ contactId: schema.pedido.contactId })
    .from(schema.pedido)
    .where(scoped(schema.pedido.organizationId, organizationId, eq(schema.pedido.id, pedidoId)))
    .limit(1);
  if (!p) throw new PedidoError(404, "not_found", "Pedido no encontrado");
  await db.delete(schema.pedido).where(eq(schema.pedido.id, pedidoId));
  await actualizarMonto(organizationId, p.contactId);
}
