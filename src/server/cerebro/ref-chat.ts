/**
 * De qué conversación es una petición de Nea al modelo.
 *
 * Nea no manda el id en la llamada, pero sí copia la ficha del contacto en su
 * prompt. El CRM pone ahí la referencia (`/api/bot/context`) y la recoge —y la
 * borra— en `/api/bot/llm`. Antes se adivinaba comparando textos, y un «si» de
 * un cliente podía coincidir con la petición de otro.
 */
export const CLAVE_REF_CHAT = "_ref_chat";

const REF = new RegExp(`(,\\s*)?"${CLAVE_REF_CHAT}":\\s*"(cv_[a-z0-9]+)"(\\s*,\\s*)?`, "g");

type Msg = { role: string; content: unknown };

/** Saca la referencia de los mensajes de sistema. Los del cliente no se miran. */
export function extraerRefChat<T extends Msg>(mensajes: T[]): { ref: string | null; mensajes: T[] } {
  let ref: string | null = null;
  const limpios = mensajes.map((m) => {
    if (m.role !== "system" || typeof m.content !== "string" || !m.content.includes(CLAVE_REF_CHAT)) return m;
    const content = m.content.replace(REF, (_t, antes: string | undefined, id: string, despues: string | undefined) => {
      ref ??= id;
      return antes && despues ? ", " : "";
    });
    return { ...m, content };
  });
  return { ref, mensajes: limpios };
}
