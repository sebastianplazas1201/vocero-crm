import { and, desc, eq, gt } from "drizzle-orm";
import { leerAudiosPendientes } from "@/server/cerebro/leer-audio";
import { getDb, schema } from "@/lib/db";
import { despachoActivo } from "@/server/brains/config";
import { windowMsFor } from "@/server/channels/capabilities";
import { marcarPedidaPorEquipo } from "@/server/dispatch/pedido-equipo";
import { encolarDespacho } from "@/server/dispatch/outbox";
import { iniciarWorker, programarTanda } from "@/server/dispatch/worker";
import { isWindowOpen } from "@/server/inbox/window";
import { marcarAlerta, notaDelSistema } from "@/server/marcas-agente";

export type ResultadoAnaResponde =
  | { estado: "respondiendo"; mensajes: number }
  | { estado: "sin_mensajes" }
  | { estado: "solo_audio" }
  | { estado: "ventana_cerrada" }
  | { estado: "apagada" }
  | { estado: "no_existe" };

/**
 * «Que Ana responda» / «Devolver a Ana»: reactiva la IA en el chat y le
 * entrega lo que el cliente escribió y nadie contestó.
 *
 * Por qué existe: al pausar y reactivar a Ana, lo que el cliente escribió en
 * medio nunca le llegaba (Andy Bernal, 14 dic: «¿las opciones para el 31 son
 * las mismas?» quedó sin respuesta). El botón está siempre en el chat: aunque
 * el equipo haya escrito lo último, Ana lee TODO y retoma desde donde va.
 */
export async function anaRespondeAhora(organizationId: string, conversationId: string): Promise<ResultadoAnaResponde> {
  const db = getDb();
  const [conv] = await db
    .select({
      id: schema.conversation.id,
      channel: schema.conversation.channel,
      isTest: schema.conversation.isTest,
      lastInboundAt: schema.conversation.lastInboundAt,
    })
    .from(schema.conversation)
    .where(and(eq(schema.conversation.organizationId, organizationId), eq(schema.conversation.id, conversationId)))
    .limit(1);
  if (!conv || conv.isTest) return { estado: "no_existe" };

  const [perfil] = await db
    .select({ enabled: schema.agentProfile.enabled })
    .from(schema.agentProfile)
    .where(eq(schema.agentProfile.organizationId, organizationId))
    .limit(1);
  if (!perfil?.enabled || !despachoActivo()) return { estado: "apagada" };

  await db
    .update(schema.conversation)
    .set({ aiEnabled: true, handoffAt: null, handoffReason: null, updatedAt: new Date() })
    .where(eq(schema.conversation.id, conversationId));

  // Lo que se le entrega: lo que el cliente dejó sin respuesta; si lo último
  // lo escribió el equipo, la última ráfaga del cliente. Ana igual lee el chat
  // completo (lo agrega el proxy) y sigue desde donde va.
  await leerAudiosPendientes(organizationId, conversationId);
  const recientes = await db
    .select({
      id: schema.message.id,
      type: schema.message.type,
      direction: schema.message.direction,
      descripcion: schema.mediaAsset.descripcion,
    })
    .from(schema.message)
    .leftJoin(schema.mediaAsset, eq(schema.mediaAsset.id, schema.message.mediaAssetId))
    .where(eq(schema.message.conversationId, conversationId))
    .orderBy(desc(schema.message.createdAt))
    .limit(40);
  const primeraEntrante = recientes.findIndex((m) => m.direction === "in");
  if (primeraEntrante === -1) return { estado: "sin_mensajes" };
  const rafaga: { id: string; type: string; descripcion: string | null }[] = [];
  for (const m of recientes.slice(primeraEntrante)) {
    if (m.direction !== "in") break;
    rafaga.push(m);
    if (rafaga.length >= 5) break;
  }
  const legibles = rafaga.filter((m) => m.type !== "audio" || m.descripcion).reverse();
  if (!legibles.length) return { estado: "solo_audio" };
  if (!isWindowOpen(conv.lastInboundAt, new Date(), windowMsFor(conv.channel))) return { estado: "ventana_cerrada" };

  const desde = new Date();
  marcarPedidaPorEquipo(conversationId);
  const { notBefore } = await encolarDespacho({
    organizationId,
    conversationId,
    messageIds: legibles.map((m) => m.id),
    inmediato: true,
  });
  iniciarWorker();
  programarTanda(notBefore);
  setTimeout(() => void avisarSiNoRespondio(organizationId, conversationId, desde), ESPERA_RESPUESTA_MS).unref?.();
  return { estado: "respondiendo", mensajes: legibles.length };
}

/** Lo normal son 5 a 15 s; con reintentos del modelo, hasta un minuto. */
const ESPERA_RESPUESTA_MS = 90_000;

/** El botón nunca falla en silencio: si no salió ningún mensaje, el equipo se entera. */
async function avisarSiNoRespondio(organizationId: string, conversationId: string, desde: Date): Promise<void> {
  try {
    const [salio] = await getDb()
      .select({ id: schema.message.id })
      .from(schema.message)
      .where(
        and(
          eq(schema.message.organizationId, organizationId),
          eq(schema.message.conversationId, conversationId),
          eq(schema.message.direction, "out"),
          gt(schema.message.createdAt, desde)
        )
      )
      .limit(1);
    if (salio) return;
    console.warn(`[ana-responde] sin respuesta en ${conversationId}`);
    await notaDelSistema(organizationId, conversationId, "⚠️ Se le pidió a Ana que respondiera, pero no escribió nada. Responde tú este chat.");
    await marcarAlerta(organizationId, conversationId, "Ana no respondió cuando se le pidió: responde tú");
  } catch (err) {
    console.error("[ana-responde] no se pudo comprobar la respuesta", err);
  }
}
