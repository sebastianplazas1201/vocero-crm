import {
  MAX_TEXT_CHARS_ANY_CHANNEL,
  TEXT_TOO_LONG_ANY_CHANNEL,
} from "@/server/channels/capabilities";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { SendError, sendText } from "@/server/inbox/send";
import { guardarRespuestaDePrueba } from "@/server/lab/sandbox";
import { after } from "next/server";
import { ejecutarMarcas, marcarAlerta, notaDelSistema, parsearMarcas } from "@/server/marcas-agente";
import { registrarDescarte, revisarRespuesta, revisorActivo } from "@/server/cerebro/revisor";
import {
  clienteEscribioHacePoco,
  conversacionEnCurso,
  esRellenoGenerico,
  quitarEmojis,
  quitarMarcadores,
  separarNotasInternas,
} from "@/server/filtro-respuesta";
import { aplicarGuardiaDeFecha } from "@/server/cerebro/guardia-fecha";
import { pedidaPorEquipo } from "@/server/dispatch/pedido-equipo";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  conversationId: z.string().min(1),
  // 022: el tope de aquí es el del canal que más admite; el de cada canal
  // lo comprueba el envío y sale como el mismo 422 `invalid_body` de siempre.
  text: z.string().min(1).max(MAX_TEXT_CHARS_ANY_CHANNEL, TEXT_TOO_LONG_ANY_CHANNEL),
});

/**
 * Envío del cerebro externo A TRAVÉS del CRM: el token de WhatsApp nunca sale
 * de aquí. Usa el mismo camino que el composer de la bandeja (`sendText`), así
 * que el mensaje queda en el hilo marcado como IA, respeta la ventana de 24 h
 * y hereda el guard de sandbox del Laboratorio.
 *
 * 033 — En una conversación de prueba del Laboratorio (`is_test`) la
 * respuesta se GUARDA en el hilo y no se envía: es como un cerebro externo
 * contesta una corrida. Antes respondía 409 `sandbox_violation`.
 *
 * 409 tipados: ai_paused (un humano tomó la conversación) · window_closed ·
 * sandbox_violation · message_limit (022: el canal no admite más mensajes
 * hasta que el cliente escriba; hoy, el tope de TikTok).
 */
export async function POST(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;

  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }

  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  // Gate de handoff: el bot JAMÁS habla sobre una conversación pausada. Se
  // relee aquí porque entre que el bot pidió el contexto y armó su respuesta
  // (segundos de un LLM) el dueño pudo haber tomado la conversación.
  const db = getDb();
  const convs = await db
    .select({
      aiEnabled: schema.conversation.aiEnabled,
      handoffAt: schema.conversation.handoffAt,
      isTest: schema.conversation.isTest,
    })
    .from(schema.conversation)
    .where(
      and(
        eq(schema.conversation.organizationId, organizationId),
        eq(schema.conversation.id, body.data.conversationId)
      )
    )
    .limit(1);
  const conv = convs[0];
  if (!conv) return apiError(404, "not_found", "Conversación no encontrada");
  if (!conv.aiEnabled || conv.handoffAt) {
    return apiError(409, "ai_paused", "La IA está en pausa en esta conversación");
  }
  // Marcas del cerebro ([[ENVIAR: …]], [[LISTA: …]], [[ALERTA: …]], [[PAGO]]):
  // se quitan del texto y se ejecutan después de enviarlo.
  const marcas = parsearMarcas(body.data.text);
  marcas.texto = quitarMarcadores(quitarEmojis(marcas.texto));
  // Notas internas del modelo («Aclaración para el equipo…»): nunca al cliente.
  const internas = separarNotasInternas(marcas.texto);
  marcas.texto = internas.texto;
  if (internas.notas.length) {
    const conversacion = body.data.conversationId;
    after(() => guardarNotasInternas(organizationId, conversacion, internas.notas));
  }
  const sinTareas =
    !marcas.recursos.length && !marcas.listas.length && !marcas.alertas.length && !marcas.pago && !marcas.cerrar;
  if (
    sinTareas &&
    esRellenoGenerico(marcas.texto) &&
    (await conversacionEnCurso(organizationId, body.data.conversationId))
  ) {
    // Saludo repetido en mitad de la conversación: no sale.
    console.info(`[bot] relleno descartado en ${body.data.conversationId}: ${marcas.texto}`);
    return Response.json({ messageId: null, status: "skipped" });
  }
  if (
    !conv.isTest &&
    !pedidaPorEquipo(body.data.conversationId) &&
    !(await clienteEscribioHacePoco(organizationId, body.data.conversationId))
  ) {
    // Seguimiento del cerebro: los envía el CRM con horario (seguimientos.ts).
    console.info(`[bot] seguimiento del cerebro bloqueado en ${body.data.conversationId}`);
    return Response.json({ messageId: null, status: "skipped" });
  }
  // Sin fecha de entrega acordada no salen los datos de pago.
  await aplicarGuardiaDeFecha(organizationId, body.data.conversationId, marcas);
  if (conv.isTest) {
    const guardada = await guardarRespuestaDePrueba({
      organizationId,
      conversationId: body.data.conversationId,
      text: marcas.texto || body.data.text,
    });
    return Response.json({ messageId: guardada.messageId, status: "sent" });
  }

  const conversationId = body.data.conversationId;

  // El revisor lee toda la conversación antes de que salga la respuesta. Se
  // hace después de contestarle al cerebro: puede tardar hasta minuto y medio.
  if (revisorActivo()) {
    const recibido = new Date();
    const borrador = body.data.text;
    after(() => revisarYEnviar(organizationId, conversationId, borrador, recibido));
    return Response.json({ messageId: null, status: "queued" });
  }

  const conTareas =
    marcas.recursos.length > 0 || marcas.listas.length > 0 || marcas.alertas.length > 0 || marcas.pago || Boolean(marcas.cerrar);
  try {
    let messageId: string | null = null;
    if (marcas.texto) {
      const result = await sendText({
        conversationId,
        organizationId,
        text: marcas.texto,
        aiGenerated: true,
      });
      messageId = result.messageId;
    }
    if (conTareas) after(() => ejecutarMarcas(organizationId, conversationId, marcas));
    return Response.json({ messageId });
  } catch (err) {
    if (err instanceof SendError) {
      if (err.code === "window_closed") {
        return apiError(409, "window_closed", err.message);
      }
      if (err.code === "sandbox_violation") {
        return apiError(409, "sandbox_violation", err.message);
      }
      if (err.code === "message_limit") {
        return apiError(409, "message_limit", err.message);
      }
      // Un texto de más de 4,096 caracteres por WhatsApp ya daba 422
      // `invalid_body` (lo cortaba el esquema): se conserva el código.
      if (err.code === "text_too_long") {
        return apiError(422, "invalid_body", err.message);
      }
      return apiError(502, err.code, err.message);
    }
    throw err;
  }
}

/** ¿El cliente escribió algo después de que llegó este borrador? */
async function clienteEscribioDespues(organizationId: string, conversationId: string, desde: Date): Promise<boolean> {
  const [m] = await getDb()
    .select({ id: schema.message.id })
    .from(schema.message)
    .where(
      and(
        eq(schema.message.organizationId, organizationId),
        eq(schema.message.conversationId, conversationId),
        eq(schema.message.direction, "in"),
        gt(schema.message.createdAt, desde)
      )
    )
    .limit(1);
  return Boolean(m);
}

async function revisarYEnviar(organizationId: string, conversationId: string, borrador: string, recibido: Date) {
  try {
    const rev = await revisarRespuesta({ organizationId, conversationId, borrador });
    if (await clienteEscribioDespues(organizationId, conversationId, recibido)) {
      // El siguiente turno ya trae lo nuevo: este borrador quedó viejo.
      await registrarDescarte(organizationId, conversationId, borrador);
      return;
    }
    const [conv] = await getDb()
      .select({ aiEnabled: schema.conversation.aiEnabled, handoffAt: schema.conversation.handoffAt })
      .from(schema.conversation)
      .where(eq(schema.conversation.id, conversationId))
      .limit(1);
    if (!conv || !conv.aiEnabled || conv.handoffAt) return;
    if (rev.accion === "esperar") {
      await marcarAlerta(organizationId, conversationId, `Ana prefirió no responder: ${rev.motivo}`);
      return;
    }
    const marcas = parsearMarcas(rev.texto);
    marcas.texto = quitarMarcadores(quitarEmojis(marcas.texto));
    const internas = separarNotasInternas(marcas.texto);
    marcas.texto = internas.texto;
    if (internas.notas.length) await guardarNotasInternas(organizationId, conversationId, internas.notas);
    await aplicarGuardiaDeFecha(organizationId, conversationId, marcas);
    if (marcas.texto) {
      await sendText({ conversationId, organizationId, text: marcas.texto, aiGenerated: true });
    }
    if (marcas.recursos.length || marcas.listas.length || marcas.alertas.length || marcas.pago || marcas.cerrar) {
      await ejecutarMarcas(organizationId, conversationId, marcas);
    }
  } catch (err) {
    console.error(`[revisor] ${conversationId}:`, err instanceof Error ? err.message : err);
  }
}

/** Lo que el modelo quiso decirle al equipo queda como nota y alerta, nunca en el chat. */
async function guardarNotasInternas(organizationId: string, conversationId: string, notas: string[]) {
  try {
    console.warn(`[bot] nota interna retenida en ${conversationId}`);
    await notaDelSistema(
      organizationId,
      conversationId,
      `🔒 Ana escribió una nota interna que NO se le envió al cliente: «${notas.join(" ").slice(0, 600)}»`
    );
    await marcarAlerta(organizationId, conversationId, "Ana dejó una nota interna (no se envió): revisa el chat");
  } catch (err) {
    console.error("[bot] no se pudo guardar la nota interna", err);
  }
}
