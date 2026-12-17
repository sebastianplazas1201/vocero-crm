import { and, desc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { pedidaDesde } from "@/server/dispatch/pedido-equipo";
import { publish } from "@/server/events/bus";
import { notificarAtencionHumana } from "@/server/push";
import { clientePideUnaPersona, esFallaTecnica, toHandoffReason } from "@/server/bot/handoff";
import { notaDelSistema } from "@/server/marcas-agente";
import { avisarFallaTecnica } from "@/server/bot/falla-tecnica";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  conversationId: z.string().min(1),
  /**
   * Texto libre a propósito: el catálogo se aplica después, con fallback
   * (ver `server/bot/handoff`). Un motivo raro no puede costar el handoff.
   */
  reason: z.string().optional(),
});

/**
 * Handoff pedido por el cerebro externo: pausa la IA y deja la conversación
 * para un humano. Idempotente — solo escribe en la transición, así que
 * reintentar no pisa la hora ni el motivo original.
 *
 * Es la misma pausa que el toggle de la bandeja, y publica el mismo evento,
 * así que la app lo ve en vivo sin refrescar.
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

  const db = getDb();
  const rows = await db
    .select({
      id: schema.conversation.id,
      handoffAt: schema.conversation.handoffAt,
    })
    .from(schema.conversation)
    .where(
      and(
        eq(schema.conversation.organizationId, organizationId),
        eq(schema.conversation.id, body.data.conversationId)
      )
    )
    .limit(1);
  const conv = rows[0];
  if (!conv) return apiError(404, "not_found", "Conversación no encontrada");

  if (!conv.handoffAt) {
    // Solo se pausa si el cliente pidió una persona (o está molesto) en lo
    // último que escribió. Un handoff sin esa evidencia es un error del modelo.
    // Si el equipo ya le contestó después, o le pidió a Ana retomar, lo de
    // antes quedó atendido y no la vuelve a pausar (Carol Bernal, 17 dic).
    const [delEquipo] = await db
      .select({ at: schema.message.createdAt })
      .from(schema.message)
      .where(
        and(
          eq(schema.message.conversationId, conv.id),
          eq(schema.message.direction, "out"),
          eq(schema.message.origin, "operator")
        )
      )
      .orderBy(desc(schema.message.createdAt))
      .limit(1);
    const desde = new Date(
      Math.max(Date.now() - 2 * 60 * 60 * 1000, delEquipo?.at.getTime() ?? 0, pedidaDesde(conv.id)?.getTime() ?? 0)
    );
    const recientes = await db
      .select({ text: schema.message.text })
      .from(schema.message)
      .where(
        and(
          eq(schema.message.conversationId, conv.id),
          eq(schema.message.direction, "in"),
          gt(schema.message.createdAt, desde)
        )
      )
      .orderBy(desc(schema.message.createdAt))
      .limit(4);
    if (!clientePideUnaPersona(recientes.map((m) => m.text ?? ""))) {
      // `error` no lo decide el modelo: el cerebro no pudo contestar y el
      // cliente quedó sin respuesta. Eso nunca se ignora.
      if (esFallaTecnica(body.data.reason)) {
        await avisarFallaTecnica(organizationId, conv.id);
        return Response.json({ ok: true, alerted: true });
      }
      console.warn(`[bot] handoff ignorado en ${conv.id}: el cliente no pidió una persona (motivo: ${body.data.reason ?? "—"})`);
      await notaDelSistema(
        organizationId,
        conv.id,
        "↩️ Ana intentó pasarle este chat a una persona sin que el cliente lo pidiera. Se ignoró: Ana sigue atendiendo."
      ).catch(() => {});
      return Response.json({ ok: true, ignored: true });
    }
    await db
      .update(schema.conversation)
      .set({
        aiEnabled: false,
        handoffAt: new Date(),
        handoffReason: toHandoffReason(body.data.reason),
        updatedAt: new Date(),
      })
      .where(eq(schema.conversation.id, conv.id));
    publish(organizationId, {
      type: "conversation.updated",
      data: { conversation: { id: conv.id } },
    });
    void notificarAtencionHumana(organizationId, conv.id, "Ana pidió que lo atienda una persona");
  }
  return Response.json({ ok: true });
}
