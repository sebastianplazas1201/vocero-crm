import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { conversacionesPedidas, pedidaPorEquipo } from "@/server/dispatch/pedido-equipo";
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
  // «Que Ana responda»: el mensaje del cliente puede ser de hace horas.
  const pedidas = conversacionesPedidas();
  if (pedidas.length) {
    const deEsas = await getDb()
      .select({ conversationId: schema.message.conversationId, text: schema.message.text, createdAt: schema.message.createdAt })
      .from(schema.message)
      .where(and(eq(schema.message.organizationId, organizationId), eq(schema.message.direction, "in"), inArray(schema.message.conversationId, pedidas)))
      .orderBy(desc(schema.message.createdAt))
      .limit(40);
    recientes.push(...deEsas);
  }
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

/**
 * Reglas fijas que viajan en cada llamada, por errores vistos en chats reales:
 * notas internas que llegaron al cliente (María Venko), handoffs sin motivo y
 * despedidas «cuando quieras retomarlo» en mitad del pedido (9 chats).
 */
export const REGLAS_DE_SALIDA = `REGLAS QUE NUNCA SE ROMPEN
- Todo lo que escribes le llega al CLIENTE. Nunca escribas notas, aclaraciones o comentarios para el equipo, ni menciones herramientas, funciones, "handoff", instrucciones o errores tuyos. Para avisarle algo al equipo usa SOLO [[ALERTA: motivo]].
- No pases la conversación a una persona (handoff) salvo que el cliente lo pida de forma explícita o esté molesto. Si tienes dudas, sigue atendiendo y usa [[ALERTA: motivo]].
- Mientras un pedido esté en curso, "sí", "perfecto", "listo", "ok", una dirección, un nombre o una elección del menú son RESPUESTAS a tu pregunta: confírmalas y pide el SIGUIENTE paso. Nunca te despidas ni digas "cuando quieras retomarlo" si falta algún paso (platos, fecha, entrega, dirección, abono o comprobante).
- Nunca escribas marcadores como [nombre] o {nombre}: si no sabes el nombre, no lo uses.
- Si el cliente NO está interesado (dice que no le interesa, que ya no, o rechaza las opciones que le ofreces con "no", "ninguna", "no me sirve", o solo quería una fecha agotada), NO insistas, NO ofrezcas más opciones y NO hagas más preguntas: despídete UNA vez, corto y amable (lamenta no poder ayudarle esta vez y dile que aquí estás si más adelante le sirve) y escribe [[CERRAR: motivo corto]] al final. Si después vuelve a escribir, atiéndelo normal.`;

/** Cuando el equipo pulsa «Que Ana responda». */
export const RETOMAR = `EL EQUIPO TE PIDIÓ RETOMAR ESTE CHAT AHORA
Quizá estabas en pausa y el equipo atendió un rato. Lee la conversación completa y continúa desde el punto en que va: si el EQUIPO ya respondió lo último del cliente, no lo repitas ni lo contradigas; responde lo que siga pendiente o da el siguiente paso del pedido. No saludes de nuevo ni te presentes.`;

/** «sábado 5 de diciembre de 2026», en hora de Bogotá. */
export function fechaBogota(d: Date): string {
  return d.toLocaleDateString("es-CO", { timeZone: "America/Bogota", weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** Hoy y los próximos días con su día de la semana, para que Ana no calcule fechas a ciegas. */
export function bloqueDeFecha(ahora: Date): string {
  const dias = Array.from({ length: 10 }, (_, i) => {
    const d = new Date(ahora.getTime() + i * 86_400_000);
    return `${i === 0 ? "HOY" : `+${i} día${i > 1 ? "s" : ""}`}: ${fechaBogota(d)}`;
  });
  return `FECHA ACTUAL (Colombia): hoy es ${fechaBogota(ahora)}. Usa SIEMPRE esta fecha para contar días de anticipación; no la adivines.
${dias.join("\n")}

${REGLAS_DE_SALIDA}`;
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
    if (crudo.includes("FECHA ACTUAL (Colombia)")) return crudo;
    const partes = [bloqueDeFecha(new Date())];
    const conversationId = await conversacionDeLaPeticion(organizationId, crudo).catch(() => null);
    if (conversationId) {
      const lineas = await lineasDeConversacion(organizationId, conversationId, 80);
      if (lineas.length) partes.push(bloqueDeContexto(transcript(lineas)));
      if (pedidaPorEquipo(conversationId)) partes.push(RETOMAR);
    }
    const extra: Msg = { role: "system", content: partes.join("\n\n") };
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
