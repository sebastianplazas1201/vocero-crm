import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

/**
 * Limpieza de lo que escribe la IA antes de que salga al cliente.
 *
 * - Sin emojis (regla del negocio).
 * - Un «¿En qué te puedo ayudar?» suelto en mitad de una conversación es
 *   relleno: pasa cuando al cerebro le llega un mensaje que ya contestó (el
 *   cliente escribió en dos trozos) y no tiene nada nuevo que decir.
 */

const EMOJI = /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|‍|️|⃣)/gu;

export function quitarEmojis(texto: string): string {
  return texto
    .replace(EMOJI, "")
    .replace(/[ \t]+([.,!?;:])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

const RELLENO =
  /^(?:¡?\s*(?:hola|buen[oa]s?(?:\s+(?:d[ií]as?|tardes?|noches?))?)\b[^.!?¿]*[.!?]?\s*)?(?:soy ana[^.!?¿]*[.!?]?\s*)?¿?\s*(?:en\s+qu[eé]|c[oó]mo)\s+(?:(?:te|le|les)\s+)?(?:puedo|podemos)\s+(?:ayudar|colaborar|servir)[^?]*\?*\s*$/i;

/** ¿El mensaje entero es solo un saludo / ofrecimiento de ayuda? */
export function esRellenoGenerico(texto: string): boolean {
  const t = texto.trim();
  return t.length > 0 && t.length <= 140 && RELLENO.test(t);
}

/** 12 h: la misma frontera que usa el despacho para «la conversación empieza». */
const EN_CURSO_MS = 12 * 60 * 60 * 1000;

/** Ana ya le escribió hace poco: no es momento de volver a saludar (un «Hola» de una persona no cuenta). */
export async function conversacionEnCurso(organizationId: string, conversationId: string): Promise<boolean> {
  const [ultima] = await getDb()
    .select({ id: schema.message.id })
    .from(schema.message)
    .where(
      and(
        eq(schema.message.organizationId, organizationId),
        eq(schema.message.conversationId, conversationId),
        eq(schema.message.direction, "out"),
        eq(schema.message.aiGenerated, true),
        gt(schema.message.createdAt, new Date(Date.now() - EN_CURSO_MS))
      )
    )
    .orderBy(desc(schema.message.createdAt))
    .limit(1);
  return Boolean(ultima);
}

/**
 * ¿El cliente escribió hace poco? Un mensaje del cerebro sin un entrante
 * reciente es un seguimiento suyo: esos los manda el CRM (`seguimientos.ts`),
 * con horario y dentro de la ventana de 24 h.
 */
export async function clienteEscribioHacePoco(organizationId: string, conversationId: string, ms = 30 * 60_000): Promise<boolean> {
  const [ultimo] = await getDb()
    .select({ createdAt: schema.message.createdAt })
    .from(schema.message)
    .where(
      and(
        eq(schema.message.organizationId, organizationId),
        eq(schema.message.conversationId, conversationId),
        eq(schema.message.direction, "in")
      )
    )
    .orderBy(desc(schema.message.createdAt))
    .limit(1);
  return Boolean(ultimo && Date.now() - ultimo.createdAt.getTime() <= ms);
}

/** Tras un mensaje del equipo, Ana se calla este rato para no pisarlo. */
export const PAUSA_TRAS_HUMANO_MS = 2 * 60 * 60 * 1000;

/**
 * ¿Una persona del equipo escribió en este chat hace poco (desde el CRM o
 * desde el teléfono)? Si sí, la IA no responde: dos voces a la vez confunden
 * al cliente. Las plantillas (campañas) no cuentan.
 */
export async function humanoIntervinoHacePoco(
  organizationId: string,
  conversationId: string,
  ms = PAUSA_TRAS_HUMANO_MS
): Promise<boolean> {
  const [ultimo] = await getDb()
    .select({ id: schema.message.id })
    .from(schema.message)
    .where(
      and(
        eq(schema.message.organizationId, organizationId),
        eq(schema.message.conversationId, conversationId),
        eq(schema.message.direction, "out"),
        eq(schema.message.aiGenerated, false),
        inArray(schema.message.origin, ["operator", "manual"]),
        gt(schema.message.createdAt, new Date(Date.now() - ms))
      )
    )
    .limit(1);
  return Boolean(ultimo);
}

/**
 * Notas internas que el modelo a veces escribe DENTRO del mensaje al cliente
 * («Aclaración para el equipo: llamé a la herramienta de handoff por error…»).
 * Nunca deben salir: se quitan por párrafo y quedan como nota para el equipo.
 *
 * Las palabras son las de la trastienda (herramientas, handoff, instrucciones,
 * notas internas), que en una conversación de restaurante no aparecen.
 */
const NOTA_INTERNA = new RegExp(
  [
    String.raw`aclaraci[oó]n\s+(?:para|al)\s+(?:el\s+)?equipo`,
    String.raw`nota\s+(?:interna|para\s+(?:el\s+)?equipo)`,
    String.raw`(?:^|\n)\s*\(?\s*(?:para\s+el\s+equipo|al\s+equipo|equipo)\s*:`,
    String.raw`\bhand\s*-?\s*off\b`,
    String.raw`\bherramienta(?:s)?\b`,
    String.raw`\b(?:tool|function)\s*(?:call|calling)?\b`,
    String.raw`\bsystem\s*prompt\b|\bprompt\b`,
    String.raw`\bmis\s+instrucciones\b|\blas\s+instrucciones\s+(?:me|del\s+sistema)\b`,
    String.raw`\b(?:llam[eé]|ejecut[eé]|invoqu[eé]|us[eé])\s+(?:a\s+)?(?:la|el)\s+(?:herramienta|funci[oó]n|tool)\b`,
    String.raw`\bya\s+se\s+ejecutar[aá]\b`,
    String.raw`\[\s*(?:interno|nota|sistema)\s*[:\]]`,
  ].join("|"),
  "i"
);

/** Separa del texto los párrafos que son notas internas. */
export function separarNotasInternas(texto: string): { texto: string; notas: string[] } {
  const parrafos = texto.split(/\n\s*\n/);
  const quedan: string[] = [];
  const notas: string[] = [];
  for (const p of parrafos) {
    if (!p.trim()) continue;
    if (NOTA_INTERNA.test(p)) {
      // Lo que va ANTES de la nota en el mismo párrafo (p. ej. un saludo) se
      // salva; desde la nota hasta el final del párrafo, todo es nota.
      const frases = p.split(/(?<=[.!?])\s+/);
      const desde = frases.findIndex((f) => NOTA_INTERNA.test(f));
      const corte = desde === -1 ? 0 : desde;
      const antes = frases.slice(0, corte).join(" ").trim();
      notas.push(frases.slice(corte).join(" ").trim());
      if (antes) quedan.push(antes);
      continue;
    }
    quedan.push(p.trim());
  }
  return { texto: quedan.join("\n\n").trim(), notas };
}

/** «Gracias, [nombre].» → «Gracias.»: un marcador sin llenar nunca sale. */
export function quitarMarcadores(texto: string): string {
  return texto
    .replace(/[ \t]*,?[ \t]*[[{]\s*(?:nombre|name|cliente|apellido)\s*[\]}]/gi, "")
    .replace(/[ \t]+([.,!?;:])/g, "$1")
    .trim();
}
