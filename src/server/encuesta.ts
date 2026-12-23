import { and, desc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  calificacionDe,
  CALIFICACIONES,
  esComentario,
  numeroFinal,
  PIE_ENCUESTA,
  PLANTILLA_ENCUESTA,
  PLANTILLA_ENCUESTA_IMAGEN,
  RESPUESTA_A_COMENTARIO,
  respuestaACalificacion,
  rotuloDe,
  textoDeConfirmacionFinal,
  textoDeEncuesta,
  variablesDeEncuesta,
} from "@/lib/encuesta";
import { upsertFicha } from "@/server/bot/ficha";
import { renderFactura, renderPortadaEncuesta } from "@/server/factura";
import { sendInteractiveButtons, sendMediaMessage, sendText } from "@/server/inbox/send";
import { isWindowOpen } from "@/server/inbox/window";
import { marcarAlerta, notaDelSistema } from "@/server/marcas-agente";
import { sendTemplate, syncTemplates } from "@/server/whatsapp/templates";

/**
 * Cierre de un pedido: pagado al 100 %, entregado y con encuesta. La encuesta
 * SOLO sale cuando alguien del equipo lo pide; pagar por adelantado no la
 * dispara, porque el cliente todavía no ha recibido la cena.
 */

const H = 3_600_000;
/** Dos clics seguidos (o dos personas a la vez) no mandan dos encuestas. */
const REPETIR = 10 * 60_000;
/** Hasta cuándo un «Excelente» suelto se entiende como respuesta. */
const VIGENCIA = 14 * 24 * H;
const PARA_COMENTAR = 24 * H;

export type ResultadoEncuesta = { ok: true } | { ok: false; status: number; error: string };

type Pedido = typeof schema.pedido.$inferSelect;

export async function negocioDeFactura(organizationId: string): Promise<string> {
  const fijo = process.env.NOMBRE_NEGOCIO_FACTURA?.trim();
  if (fijo) return fijo;
  const [org] = await getDb()
    .select({ name: schema.organization.name })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  return org?.name || "Tu pedido";
}

export const portadaDeEncuesta = (organizationId: string): Promise<Buffer> =>
  negocioDeFactura(organizationId).then(renderPortadaEncuesta);

/** La confirmación final se dibuja con los datos de hoy; la original del pedido no se toca. */
export async function imagenFinal(p: Pedido): Promise<Buffer> {
  return renderFactura({
    negocio: await negocioDeFactura(p.organizationId),
    numero: numeroFinal(p.numero),
    emitida: (p.finalEnviadaAt ?? new Date()).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Bogota" }),
    cliente: p.cliente,
    lineas: p.lineas,
    fechaEntrega: p.fechaEntrega ?? undefined,
    entrega: p.entrega ?? undefined,
    total: p.total,
    abono: p.abonoInicial ?? 0,
    final: true,
  });
}

/** La envía y lo anota. Solo con la ventana de 24 h abierta. */
export async function enviarConfirmacionFinal(p: Pedido, conversationId: string): Promise<void> {
  await sendMediaMessage({
    organizationId: p.organizationId,
    conversationId,
    file: { data: await imagenFinal(p), mimeType: "image/png", fileName: `pedido-${numeroFinal(p.numero)}.png` },
    caption: textoDeConfirmacionFinal(p.numero, p.cliente, p.total),
  });
  await getDb()
    .update(schema.pedido)
    .set({ finalEnviadaAt: new Date() })
    .where(scoped(schema.pedido.organizationId, p.organizationId, eq(schema.pedido.id, p.id)));
}

/** Marca el pedido como entregado y, si se pide, envía la encuesta al chat. */
export async function cerrarPedido(input: {
  organizationId: string;
  pedidoId: string;
  conversationId: string | null;
  enviar: boolean;
}): Promise<ResultadoEncuesta> {
  const { organizationId } = input;
  const db = getDb();
  const mio = scoped(schema.pedido.organizationId, organizationId, eq(schema.pedido.id, input.pedidoId));
  const [p] = await db.select().from(schema.pedido).where(mio).limit(1);
  if (!p) return { ok: false, status: 404, error: "Pedido no encontrado" };
  if (p.total <= 0 || p.abono < p.total) {
    return { ok: false, status: 409, error: "El pedido todavía tiene saldo: edita el abono cuando el cliente termine de pagar" };
  }
  const ahora = new Date();
  if (!p.entregadoAt) await db.update(schema.pedido).set({ entregadoAt: ahora }).where(mio);
  if (!input.enviar) return { ok: true };

  if (p.satisfaccion) return { ok: false, status: 409, error: "El cliente ya respondió la encuesta de este pedido" };
  if (!input.conversationId) return { ok: false, status: 409, error: "El cliente no tiene chat de WhatsApp" };
  const [conv] = await db
    .select({ id: schema.conversation.id, lastInboundAt: schema.conversation.lastInboundAt })
    .from(schema.conversation)
    .where(scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.id, input.conversationId)))
    .limit(1);
  if (!conv) return { ok: false, status: 404, error: "Conversación no encontrada" };

  const reservado = await db
    .update(schema.pedido)
    .set({ encuestaAt: ahora, encuestaConversationId: conv.id, encuestaMensajeId: null })
    .where(and(mio, or(isNull(schema.pedido.encuestaAt), lt(schema.pedido.encuestaAt, new Date(ahora.getTime() - REPETIR)))))
    .returning({ id: schema.pedido.id });
  if (!reservado.length) return { ok: false, status: 409, error: "La encuesta se acaba de enviar" };

  try {
    let messageId: string;
    if (isWindowOpen(conv.lastInboundAt)) {
      // Primero la confirmación final; la encuesta queda de última, con sus botones a la mano.
      if (!p.finalEnviadaAt) await enviarConfirmacionFinal(p, conv.id);
      ({ messageId } = await sendInteractiveButtons({
        organizationId,
        conversationId: conv.id,
        cuerpo: textoDeEncuesta(p.cliente, p.total),
        botones: CALIFICACIONES.map((c) => c.rotulo),
        imagen: await portadaDeEncuesta(organizationId),
        pie: PIE_ENCUESTA,
      }));
    } else {
      // Con la ventana cerrada solo cabe la plantilla: la final va cuando responda.
      ({ messageId } = await sendTemplate({
        organizationId,
        conversationId: conv.id,
        templateId: await plantillaAprobada(organizationId),
        variables: variablesDeEncuesta(p.cliente, p.total),
      }));
    }
    await db.update(schema.pedido).set({ encuestaMensajeId: messageId }).where(mio);
  } catch (err) {
    // No salió: queda como estaba, para poder intentarlo otra vez.
    await db
      .update(schema.pedido)
      .set({ encuestaAt: p.encuestaAt, encuestaConversationId: p.encuestaConversationId, encuestaMensajeId: p.encuestaMensajeId })
      .where(mio);
    return { ok: false, status: 409, error: err instanceof Error ? err.message : "No se pudo enviar por WhatsApp" };
  }
  await notaDelSistema(organizationId, conv.id, `✅ Pedido ${p.numero} pagado al 100 % y entregado · encuesta enviada`).catch(() => {});
  return { ok: true };
}

/** La de imagen si ya está aprobada; si no, la de solo texto. */
async function plantillaAprobada(organizationId: string): Promise<string> {
  const buscar = () =>
    getDb()
      .select({ id: schema.template.id, name: schema.template.name, status: schema.template.status })
      .from(schema.template)
      .where(
        scoped(schema.template.organizationId, organizationId, inArray(schema.template.name, [PLANTILLA_ENCUESTA_IMAGEN, PLANTILLA_ENCUESTA]))
      );
  let todas = await buscar();
  if (todas.some((t) => t.status === "pending")) {
    // Los avisos de aprobación no siempre llegan por webhook.
    await syncTemplates(organizationId).catch(() => 0);
    todas = await buscar();
  }
  const aprobadas = todas.filter((t) => t.status === "approved");
  const t = aprobadas.find((x) => x.name === PLANTILLA_ENCUESTA_IMAGEN) ?? aprobadas[0];
  if (t) return t.id;
  throw new Error(
    !todas.some((x) => x.status === "pending")
      ? `Pasaron más de 24 horas desde su último mensaje y la plantilla «${PLANTILLA_ENCUESTA}» no está aprobada por Meta. La cena quedó marcada como entregada.`
      : "Pasaron más de 24 horas desde su último mensaje y Meta sigue revisando la plantilla de la encuesta. La cena quedó marcada como entregada; envía la encuesta cuando la aprueben o si el cliente escribe."
  );
}

/**
 * ¿Este mensaje responde una encuesta? La calificación y el comentario se
 * guardan en el pedido y se agradecen aquí mismo. Devuelve true si ya quedó
 * atendido, para que Ana no responda además.
 */
export async function atenderRespuestaDeEncuesta(input: {
  organizationId: string;
  conversationId: string;
  contactId: string;
  texto: string;
  citaWaMessageId: string | null;
}): Promise<boolean> {
  const { organizationId, conversationId, citaWaMessageId } = input;
  const calificacion = calificacionDe(input.texto);
  if (!calificacion && !esComentario(input.texto)) return false;
  const db = getDb();
  const ahora = new Date();
  const encuestas = await db
    .select({ p: schema.pedido, waMessageId: schema.message.waMessageId })
    .from(schema.pedido)
    .leftJoin(schema.message, eq(schema.message.id, schema.pedido.encuestaMensajeId))
    .where(
      scoped(
        schema.pedido.organizationId,
        organizationId,
        and(eq(schema.pedido.encuestaConversationId, conversationId), gt(schema.pedido.encuestaAt, new Date(ahora.getTime() - VIGENCIA)))
      )
    )
    .orderBy(desc(schema.pedido.encuestaAt));
  if (!encuestas.length) return false;
  const citada = citaWaMessageId ? encuestas.find((e) => e.waMessageId === citaWaMessageId) : undefined;
  // Citó otra cosa (una lista del menú, otro mensaje): no habla de la encuesta.
  if (citaWaMessageId && !citada) return false;
  const p = (citada ?? encuestas[0]!).p;
  const suya = scoped(schema.pedido.organizationId, organizationId, eq(schema.pedido.id, p.id));

  if (calificacion) {
    if (p.satisfaccion && !citada) return false;
    if (p.satisfaccion === calificacion) return true; // tocó dos veces el mismo botón
    await db.update(schema.pedido).set({ satisfaccion: calificacion, satisfaccionAt: ahora }).where(suya);
    const rotulo = rotuloDe(calificacion)!;
    await upsertFicha({ organizationId, contactId: input.contactId, ficha: { satisfaccion: rotulo } }).catch(() => {});
    await notaDelSistema(organizationId, conversationId, `⭐ Encuesta del pedido ${p.numero}: ${rotulo}`).catch(() => {});
    // Salió por plantilla: ahora que respondió, ya cabe la confirmación final.
    if (!p.finalEnviadaAt && p.total > 0 && p.abono >= p.total) {
      await enviarConfirmacionFinal(p, conversationId).catch((e) =>
        console.error("[encuesta] no salió la confirmación final", e instanceof Error ? e.message : e)
      );
    }
    await sendText({ organizationId, conversationId, text: respuestaACalificacion(calificacion) }).catch((e) =>
      console.error("[encuesta] no salió el agradecimiento", e instanceof Error ? e.message : e)
    );
    // Después de responder: enviar un mensaje del equipo limpia la alerta.
    if (calificacion === "por_mejorar") {
      await marcarAlerta(organizationId, conversationId, `Calificó «${rotulo}» el pedido ${p.numero}`).catch(() => {});
    }
    return true;
  }

  if (!p.satisfaccion || p.satisfaccionComentario || !p.satisfaccionAt) return false;
  if (ahora.getTime() - p.satisfaccionAt.getTime() > PARA_COMENTAR) return false;
  const comentario = input.texto.trim().slice(0, 1000);
  await db.update(schema.pedido).set({ satisfaccionComentario: comentario }).where(suya);
  await notaDelSistema(organizationId, conversationId, `💬 Comentario de la encuesta (pedido ${p.numero}): ${comentario}`).catch(() => {});
  await sendText({ organizationId, conversationId, text: RESPUESTA_A_COMENTARIO }).catch(() => {});
  if (p.satisfaccion === "por_mejorar") {
    await marcarAlerta(organizationId, conversationId, `Comentario de la encuesta: ${comentario}`).catch(() => {});
  }
  return true;
}
