import { and, desc, eq, gt, isNull, lt, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  calificacionDe,
  CALIFICACIONES,
  esComentario,
  PLANTILLA_ENCUESTA,
  RESPUESTA_A_COMENTARIO,
  respuestaACalificacion,
  rotuloDe,
  textoDeEncuesta,
  variablesDeEncuesta,
} from "@/lib/encuesta";
import { upsertFicha } from "@/server/bot/ficha";
import { sendInteractiveButtons, sendText } from "@/server/inbox/send";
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
    const { messageId } = isWindowOpen(conv.lastInboundAt)
      ? await sendInteractiveButtons({
          organizationId,
          conversationId: conv.id,
          cuerpo: textoDeEncuesta(p.cliente, p.total),
          botones: CALIFICACIONES.map((c) => c.rotulo),
        })
      : await sendTemplate({
          organizationId,
          conversationId: conv.id,
          templateId: await plantillaAprobada(organizationId),
          variables: variablesDeEncuesta(p.cliente, p.total),
        });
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

async function plantillaAprobada(organizationId: string): Promise<string> {
  const buscar = async () =>
    (
      await getDb()
        .select({ id: schema.template.id, status: schema.template.status })
        .from(schema.template)
        .where(scoped(schema.template.organizationId, organizationId, eq(schema.template.name, PLANTILLA_ENCUESTA)))
        .limit(1)
    )[0];
  let t = await buscar();
  if (t?.status === "pending") {
    // Los avisos de aprobación no siempre llegan por webhook.
    await syncTemplates(organizationId).catch(() => 0);
    t = await buscar();
  }
  if (t?.status === "approved") return t.id;
  throw new Error(
    !t || t.status === "rejected"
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
