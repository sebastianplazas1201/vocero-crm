import { and, desc, eq, gt, inArray, isNotNull, ne } from "drizzle-orm";
import { z } from "zod";
import { chatJson } from "@/lib/ai";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { conocimiento, lineasDeConversacion, transcript } from "@/server/cerebro/contexto";
import { modeloRevisor } from "@/server/cerebro/revisor";

/**
 * El cerebro que aprende. Cada media hora mira lo que el EQUIPO escribió en
 * los chats y le pide a la IA que saque conocimiento general y reutilizable
 * (políticas, datos del menú, cómo resolver un caso) que Ana todavía no
 * tenga. Quedan como sugerencias: al aprobarlas pasan a la base de
 * conocimiento y Ana las usa desde ese momento.
 */

const salida = z.object({
  aprendizajes: z
    .array(z.object({ pregunta: z.string(), respuesta: z.string(), evidencia: z.string().default("") }))
    .default([]),
});

export function sistemaAprendizaje(kb: string, pendientes: string): string {
  return `Eres el cerebro de un negocio que atiende por WhatsApp con una asistente de IA llamada Ana. Lees una conversación donde, además de Ana, respondió una persona del EQUIPO. Tu trabajo: identificar conocimiento NUEVO y REUTILIZABLE que el equipo enseñó (o corrigió a Ana) y que sirva para atender a OTROS clientes en el futuro.

Sí cuenta: políticas, precios y reglas, cómo se preparan o entregan los productos, cómo resolver un tipo de caso, datos del negocio, la forma correcta de responder algo en lo que Ana se equivocó.
NO cuenta: datos de este cliente (nombre, dirección, teléfono, pagos, su pedido puntual), saludos, cosas que ya están en el conocimiento actual o en las sugerencias pendientes, opiniones, o algo que no quedó claro.

Escribe cada aprendizaje como pregunta típica de cliente + respuesta clara y completa en español, lista para que Ana la use. evidencia = la frase del equipo de la que sale. Máximo 3. Si no hay nada nuevo, devuelve una lista vacía.

Responde SOLO JSON: {"aprendizajes": [{"pregunta": "...", "respuesta": "...", "evidencia": "..."}]}

=== CONOCIMIENTO ACTUAL ===
${kb}

=== SUGERENCIAS YA PENDIENTES ===
${pendientes || "(ninguna)"}`;
}

/** Hasta dónde ya se revisó, por organización (en organization.metadata). */
async function leerMarca(organizationId: string): Promise<Date> {
  const [o] = await getDb()
    .select({ metadata: schema.organization.metadata })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  try {
    const m = JSON.parse(o?.metadata ?? "{}") as { aprendizajesHasta?: string };
    if (m.aprendizajesHasta) return new Date(m.aprendizajesHasta);
  } catch {
    /* metadata vacía */
  }
  // Primera vez: los últimos 14 días, para arrancar con lo que ya pasó.
  return new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
}

async function guardarMarca(organizationId: string, hasta: Date): Promise<void> {
  const db = getDb();
  const [o] = await db
    .select({ metadata: schema.organization.metadata })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  let m: Record<string, unknown> = {};
  try {
    m = JSON.parse(o?.metadata ?? "{}") as Record<string, unknown>;
  } catch {
    m = {};
  }
  m.aprendizajesHasta = hasta.toISOString();
  await db.update(schema.organization).set({ metadata: JSON.stringify(m) }).where(eq(schema.organization.id, organizationId));
}

export async function aprenderDeLaOrganizacion(organizationId: string, maxConversaciones = 8): Promise<number> {
  const db = getDb();
  const desde = await leerMarca(organizationId);
  const ahora = new Date();
  const delEquipo = await db
    .select({ conversationId: schema.message.conversationId, createdAt: schema.message.createdAt })
    .from(schema.message)
    .innerJoin(schema.conversation, eq(schema.conversation.id, schema.message.conversationId))
    .where(
      and(
        eq(schema.message.organizationId, organizationId),
        eq(schema.message.direction, "out"),
        eq(schema.message.aiGenerated, false),
        ne(schema.message.origin, "template"),
        isNotNull(schema.message.text),
        gt(schema.message.createdAt, desde),
        eq(schema.conversation.isTest, false)
      )
    )
    .orderBy(desc(schema.message.createdAt))
    .limit(200);
  const convs = [...new Set(delEquipo.map((m) => m.conversationId))].slice(0, maxConversaciones);
  let nuevos = 0;
  for (const conversationId of convs) {
    const [kb, pendientesRows, lineas] = await Promise.all([
      conocimiento(organizationId),
      db
        .select({ p: schema.aprendizaje.pregunta })
        .from(schema.aprendizaje)
        .where(and(eq(schema.aprendizaje.organizationId, organizationId), inArray(schema.aprendizaje.estado, ["pendiente", "descartado"])))
        .limit(200),
      lineasDeConversacion(organizationId, conversationId, 80),
    ]);
    const r = await chatJson(
      salida,
      [
        { role: "system", content: sistemaAprendizaje(kb, pendientesRows.map((x) => `- ${x.p}`).join("\n")) },
        { role: "user", content: `=== CONVERSACIÓN ===\n${transcript(lineas)}` },
      ],
      { organizationId, model: modeloRevisor(), timeoutMs: 90_000 }
    );
    if (!r.ok) {
      console.warn(`[cerebro] ${conversationId}: no se pudo aprender (${r.error})`);
      // Sin llave o sin saldo: no tiene sentido seguir intentando con las demás.
      if (r.error === "not_configured") return nuevos;
      continue;
    }
    for (const a of r.data.aprendizajes.slice(0, 3)) {
      if (!a.pregunta.trim() || !a.respuesta.trim()) continue;
      await db.insert(schema.aprendizaje).values({
        id: newId("aprendizaje"),
        organizationId,
        conversationId,
        pregunta: a.pregunta.trim().slice(0, 500),
        respuesta: a.respuesta.trim().slice(0, 4000),
        evidencia: a.evidencia.trim().slice(0, 1000) || null,
      });
      nuevos++;
    }
  }
  // Si quedaron conversaciones por revisar, la marca avanza solo hasta la última revisada.
  await guardarMarca(organizationId, ahora);
  if (nuevos) console.info(`[cerebro] ${nuevos} aprendizaje(s) nuevo(s) por revisar`);
  return nuevos;
}

let corriendo = false;
export async function barrerAprendizajes(): Promise<void> {
  if (corriendo) return;
  corriendo = true;
  try {
    const orgs = await getDb().select({ id: schema.organization.id }).from(schema.organization);
    for (const o of orgs) await aprenderDeLaOrganizacion(o.id).catch((e) => console.error("[cerebro]", e));
  } finally {
    corriendo = false;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
export function iniciarAprendizajes(): void {
  if (timer) return;
  timer = setInterval(() => void barrerAprendizajes(), 30 * 60 * 1000);
  timer.unref?.();
  setTimeout(() => void barrerAprendizajes(), 60_000).unref?.();
  console.log("[boot] cerebro que aprende: revisa lo que escribe el equipo cada 30 min");
}

/** Aprobar = pasa a la base de conocimiento (con la edición que haya hecho la persona). */
export async function decidirAprendizaje(
  organizationId: string,
  id: string,
  decision: "aprobar" | "descartar",
  edicion?: { pregunta?: string; respuesta?: string }
): Promise<boolean> {
  const db = getDb();
  const [a] = await db
    .select()
    .from(schema.aprendizaje)
    .where(and(eq(schema.aprendizaje.organizationId, organizationId), eq(schema.aprendizaje.id, id)))
    .limit(1);
  if (!a || a.estado !== "pendiente") return false;
  if (decision === "descartar") {
    await db.update(schema.aprendizaje).set({ estado: "descartado", decididoAt: new Date() }).where(eq(schema.aprendizaje.id, id));
    return true;
  }
  const pregunta = edicion?.pregunta?.trim() || a.pregunta;
  const respuesta = edicion?.respuesta?.trim() || a.respuesta;
  const kbId = newId("kbEntry");
  await db.insert(schema.kbEntry).values({ id: kbId, organizationId, kind: "qa", question: pregunta, answer: respuesta });
  await db
    .update(schema.aprendizaje)
    .set({ estado: "aprobado", pregunta, respuesta, kbEntryId: kbId, decididoAt: new Date() })
    .where(eq(schema.aprendizaje.id, id));
  return true;
}
