import { and, desc, eq, gt } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { lineasDeConversacion, transcript } from "@/server/cerebro/contexto";

/**
 * La ventana de contexto de Ana. Nea solo recibe el mensaje NUEVO del cliente
 * y recuerda con su propia memoria: lo que el equipo escribe desde el CRM
 * nunca le llega. Como cada llamada de Nea al modelo pasa por el CRM
 * (`/api/bot/llm`), aquí se le agrega el chat COMPLETO —cliente, Ana y
 * equipo— antes de reenviarla. Mismo modelo, una sola llamada.
 */

type Msg = { role: string; content: unknown };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Qué conversación está pensando Nea: la que tiene un mensaje del cliente reciente cuyo texto aparece en la petición. */
export async function conversacionDeLaPeticion(organizationId: string, cuerpo: string): Promise<string | null> {
  const desde = new Date(Date.now() - 15 * 60 * 1000);
  const recientes = await getDb()
    .select({ conversationId: schema.message.conversationId, text: schema.message.text, createdAt: schema.message.createdAt })
    .from(schema.message)
    .where(and(eq(schema.message.organizationId, organizationId), eq(schema.message.direction, "in"), gt(schema.message.createdAt, desde)))
    .orderBy(desc(schema.message.createdAt))
    .limit(100);
  if (!recientes.length) return null;
  const peticion = norm(cuerpo);
  for (const m of recientes) {
    const t = m.text ? norm(m.text) : "";
    if (t.length >= 2 && peticion.includes(JSON.stringify(t).slice(1, -1))) return m.conversationId;
    if (t.length >= 2 && peticion.includes(t)) return m.conversationId;
  }
  const unicas = new Set(recientes.map((m) => m.conversationId));
  return unicas.size === 1 ? recientes[0]!.conversationId : null;
}

export function bloqueDeContexto(chat: string): string {
  return `CONTEXTO DEL CRM — CONVERSACIÓN COMPLETA CON ESTE CLIENTE (la fuente de verdad)
Léela entera antes de responder. Incluye mensajes del EQUIPO (personas de Gatos) que quizá no recuerdas: lo que dijo el EQUIPO es válido y manda; no lo repitas ni lo contradigas. Responde SOLO a lo último que escribió el CLIENTE, desde el punto en que va la conversación; nunca reinicies el pedido ni vuelvas a pedir lo que ya está en el chat. Si el equipo ya confirmó el pago o envió la factura, no vuelvas a pedir abono ni digas que lo vas a confirmar.

${chat}
--- fin del chat ---`;
}

/** Devuelve el cuerpo con el chat completo agregado como mensaje de sistema, o el mismo si no aplica. */
export async function conChatCompleto(organizationId: string, crudo: string): Promise<string> {
  try {
    const cuerpo = JSON.parse(crudo) as { messages?: Msg[] };
    if (!Array.isArray(cuerpo.messages) || !cuerpo.messages.length) return crudo;
    if (crudo.includes("CONTEXTO DEL CRM — CONVERSACIÓN COMPLETA")) return crudo;
    const conversationId = await conversacionDeLaPeticion(organizationId, crudo);
    if (!conversationId) return crudo;
    const lineas = await lineasDeConversacion(organizationId, conversationId, 80);
    if (!lineas.length) return crudo;
    const extra: Msg = { role: "system", content: bloqueDeContexto(transcript(lineas)) };
    // Después de los mensajes de sistema de Nea, antes de la conversación.
    let i = 0;
    while (i < cuerpo.messages.length && cuerpo.messages[i]!.role === "system") i++;
    cuerpo.messages.splice(i, 0, extra);
    return JSON.stringify(cuerpo);
  } catch (err) {
    console.warn("[contexto] no se agregó el chat:", err instanceof Error ? err.message : err);
    return crudo;
  }
}
