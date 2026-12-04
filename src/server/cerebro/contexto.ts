import { and, asc, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

/**
 * Lo que el revisor y el cerebro que aprende necesitan leer: la conversación
 * completa con quién dijo qué, las instrucciones de Ana y la base de
 * conocimiento. Sin recortes salvo topes de seguridad.
 */

export type LineaChat = {
  quien: "CLIENTE" | "ANA" | "EQUIPO" | "PLANTILLA";
  texto: string;
  cuando: Date;
};

const hora = (d: Date) =>
  d.toLocaleString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export function quienDijo(m: { direction: string; aiGenerated: boolean | null; origin: string | null }): LineaChat["quien"] {
  if (m.direction === "in") return "CLIENTE";
  if (m.aiGenerated) return "ANA";
  if (m.origin === "template") return "PLANTILLA";
  return "EQUIPO";
}

export function transcript(lineas: LineaChat[]): string {
  return lineas.map((l) => `[${hora(l.cuando)}] ${l.quien}: ${l.texto}`).join("\n");
}

export async function lineasDeConversacion(organizationId: string, conversationId: string, limite = 120): Promise<LineaChat[]> {
  const rows = await getDb()
    .select({
      direction: schema.message.direction,
      aiGenerated: schema.message.aiGenerated,
      origin: schema.message.origin,
      text: schema.message.text,
      type: schema.message.type,
      createdAt: schema.message.createdAt,
    })
    .from(schema.message)
    .where(and(eq(schema.message.organizationId, organizationId), eq(schema.message.conversationId, conversationId)))
    .orderBy(desc(schema.message.createdAt))
    .limit(limite);
  return rows.reverse().map((m) => ({
    quien: quienDijo(m),
    texto: (m.text?.trim() || `[${m.type}]`).slice(0, 1500),
    cuando: m.createdAt,
  }));
}

export async function instruccionesDeAna(organizationId: string): Promise<string> {
  const [p] = await getDb()
    .select({ instructions: schema.agentProfile.instructions })
    .from(schema.agentProfile)
    .where(eq(schema.agentProfile.organizationId, organizationId))
    .limit(1);
  return p?.instructions ?? "";
}

export async function conocimiento(organizationId: string, tope = 40_000): Promise<string> {
  const rows = await getDb()
    .select({ kind: schema.kbEntry.kind, q: schema.kbEntry.question, a: schema.kbEntry.answer, c: schema.kbEntry.content })
    .from(schema.kbEntry)
    .where(eq(schema.kbEntry.organizationId, organizationId))
    .orderBy(asc(schema.kbEntry.createdAt));
  const texto = rows.map((r) => (r.kind === "qa" ? `P: ${r.q}\nR: ${r.a}` : (r.c ?? ""))).join("\n\n");
  return texto.length > tope ? texto.slice(0, tope) : texto;
}

export async function fichaDelContacto(organizationId: string, conversationId: string): Promise<{ nombre: string | null; ficha: string }> {
  const [r] = await getDb()
    .select({ nombre: schema.contact.name, ficha: schema.contact.ficha })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
    .where(and(eq(schema.conversation.organizationId, organizationId), eq(schema.conversation.id, conversationId)))
    .limit(1);
  return { nombre: r?.nombre ?? null, ficha: r?.ficha ? JSON.stringify(r.ficha) : "{}" };
}
