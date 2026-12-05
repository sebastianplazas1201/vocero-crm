import { z } from "zod";
import { chatJson } from "@/lib/ai";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { conocimiento, fichaDelContacto, instruccionesDeAna, lineasDeConversacion, transcript } from "@/server/cerebro/contexto";

/**
 * El revisor: antes de que salga, un modelo más capaz lee TODA la
 * conversación, las instrucciones y el conocimiento, y decide si el borrador
 * de Ana se envía tal cual, se corrige o mejor no se envía (y se avisa al
 * equipo). Prefiere tardar unos segundos más a escribir algo por escribir.
 *
 * Si el revisor falla (sin saldo, se demora), sale el borrador: no deja al
 * cliente sin respuesta por un problema técnico.
 */

/** Apagado por defecto: una sola IA. Se enciende con REVISOR_IA=on. */
export function revisorActivo(): boolean {
  return (process.env.REVISOR_IA ?? "off").toLowerCase() === "on";
}

/** El mismo modelo de Ana (Ajustes → IA), salvo que REVISOR_MODEL diga otro. */
export function modeloRevisor(): string | undefined {
  return process.env.REVISOR_MODEL?.trim() || undefined;
}

const salida = z.object({
  veredicto: z.enum(["aprobar", "corregir", "esperar"]),
  texto: z.string().default(""),
  motivo: z.string().default(""),
});

export type Revision =
  | { accion: "enviar"; texto: string; veredicto: "aprobar" | "corregir" | "error"; motivo: string }
  | { accion: "esperar"; motivo: string };

export function sistemaRevisor(instrucciones: string, kb: string): string {
  return `Eres el supervisor de calidad de Ana, la asistente de WhatsApp de un negocio. Ana escribió un BORRADOR de respuesta. Tu trabajo es leer TODA la conversación con calma antes de decidir, y que al cliente solo le llegue una respuesta correcta y coherente.

Revisa el borrador contra la conversación completa:
- ¿Responde a lo ÚLTIMO que escribió el cliente (puede venir en varios mensajes), teniendo en cuenta todo lo anterior?
- ¿Repite una pregunta ya respondida, vuelve a saludar o presentarse, o reinicia un pedido que ya iba avanzado?
- ¿Contradice o repite lo que ya dijo el EQUIPO? Lo que dijo el equipo manda.
- ¿Inventa precios, platos, horarios o políticas que no están en las instrucciones ni en el conocimiento?
- ¿Las cuentas están bien (personas × precio, abono = 50 %, adiciones)?
- ¿Pide un abono o datos que ya se dieron o que el equipo ya confirmó?
- ¿Tono: corto, cálido, sin emojis, como indican las instrucciones?

Decide:
- "aprobar": el borrador está bien. texto = "".
- "corregir": hay errores pero tú sabes la respuesta correcta con lo que hay. texto = el mensaje FINAL completo, listo para enviar, con el mismo estilo de Ana. Conserva las marcas [[...]] del borrador que sigan aplicando (escríbelas igual, al final) y agrega [[ALERTA: motivo]] si hace falta una persona.
- "esperar": no hay forma de responder bien sin una persona (falta información, el caso es delicado o confuso). No se envía nada y se avisa al equipo. Úsalo solo cuando enviar sería peor que no responder.
motivo = una frase corta en español explicando tu decisión.

Responde SOLO JSON: {"veredicto": "...", "texto": "...", "motivo": "..."}

=== INSTRUCCIONES DE ANA ===
${instrucciones}

=== CONOCIMIENTO DEL NEGOCIO ===
${kb}`;
}

export async function revisarRespuesta(input: {
  organizationId: string;
  conversationId: string;
  borrador: string;
}): Promise<Revision> {
  const { organizationId, conversationId, borrador } = input;
  const [lineas, instrucciones, kb, contacto] = await Promise.all([
    lineasDeConversacion(organizationId, conversationId),
    instruccionesDeAna(organizationId),
    conocimiento(organizationId),
    fichaDelContacto(organizationId, conversationId),
  ]);
  const r = await chatJson(
    salida,
    [
      { role: "system", content: sistemaRevisor(instrucciones, kb) },
      {
        role: "user",
        content: `Cliente: ${contacto.nombre ?? "(sin nombre)"}\nFicha guardada: ${contacto.ficha}\n\n=== CONVERSACIÓN COMPLETA ===\n${transcript(lineas)}\n\n=== BORRADOR DE ANA (aún no enviado) ===\n${borrador}`,
      },
    ],
    { organizationId, model: modeloRevisor(), timeoutMs: 90_000 }
  );

  let revision: Revision;
  if (!r.ok) {
    console.warn(`[revisor] ${conversationId}: sin revisión (${r.error}); sale el borrador`);
    revision = { accion: "enviar", texto: borrador, veredicto: "error", motivo: r.error };
  } else if (r.data.veredicto === "esperar") {
    revision = { accion: "esperar", motivo: r.data.motivo || "Caso para una persona" };
  } else if (r.data.veredicto === "corregir" && r.data.texto.trim()) {
    revision = { accion: "enviar", texto: r.data.texto.trim(), veredicto: "corregir", motivo: r.data.motivo };
  } else {
    revision = { accion: "enviar", texto: borrador, veredicto: "aprobar", motivo: r.data.motivo };
  }

  await getDb()
    .insert(schema.revisionRespuesta)
    .values({
      id: newId("revisionRespuesta"),
      organizationId,
      conversationId,
      veredicto: revision.accion === "esperar" ? "esperar" : revision.veredicto,
      borrador,
      final: revision.accion === "enviar" ? revision.texto : null,
      motivo: revision.motivo.slice(0, 500),
    })
    .catch((e) => console.warn("[revisor] no se guardó la revisión", e instanceof Error ? e.message : e));
  return revision;
}

/** Revisión descartada porque el cliente escribió algo nuevo mientras tanto. */
export async function registrarDescarte(organizationId: string, conversationId: string, borrador: string) {
  await getDb()
    .insert(schema.revisionRespuesta)
    .values({
      id: newId("revisionRespuesta"),
      organizationId,
      conversationId,
      veredicto: "descartar",
      borrador,
      motivo: "El cliente escribió de nuevo: responde el siguiente turno con todo el contexto",
    })
    .catch(() => {});
}
