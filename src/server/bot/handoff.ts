/**
 * Motivos por los que un cerebro externo devuelve la conversación a un humano.
 *
 * El catálogo es cerrado, pero se aplica con FALLBACK, nunca rechazando: un
 * motivo fuera de lista no puede costar el handoff. Un 422 aquí dejaría al bot
 * hablándole a alguien que acaba de pedir una persona — el peor final posible
 * de esa ruta. Del otro lado hay un LLM: tarde o temprano manda "porque se
 * enojó" en vez de "hostilidad".
 */

export const HANDOFF_REASONS = [
  "cliente",
  "modelo",
  "error",
  "ventana",
  "hostilidad",
] as const;

export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export function toHandoffReason(raw: string | undefined | null): HandoffReason {
  const v = raw?.trim().toLowerCase() ?? "";
  return (HANDOFF_REASONS as readonly string[]).includes(v)
    ? (v as HandoffReason)
    : "modelo";
}

/** El cerebro devolvió el chat porque FALLÓ, no porque el modelo lo decidiera. */
export function esFallaTecnica(raw: string | undefined | null): boolean {
  return raw?.trim().toLowerCase() === "error";
}

/**
 * ¿El cliente pidió una persona o está molesto? Es la ÚNICA razón válida para
 * que Ana se pause sola. El modelo a veces llama al handoff por error (María
 * Venko, 13 dic: pidió cenas y Ana se pausó 4 horas); sin esta evidencia en lo
 * que escribió el cliente, el pedido se ignora y Ana sigue atendiendo.
 */
const PIDE_PERSONA = new RegExp(
  [
    String.raw`\b(?:una|otra)\s+persona\b`,
    String.raw`\bpersona\s+(?:real|de\s+verdad|del\s+equipo)\b`,
    String.raw`\bhumano\b`,
    String.raw`\basesor(?:a)?\b`,
    String.raw`\bagente\b`,
    String.raw`\b(?:hablar|comunicar(?:me)?|atender(?:me)?)\s+con\s+(?:alguien|una|el|la|un)\b`,
    String.raw`\balguien\s+(?:del\s+equipo|que\s+me\s+(?:atienda|ayude|llame))\b`,
    String.raw`\b(?:ll[aá]m(?:en|ame|enme|eme)|me\s+(?:pueden|puedes)\s+llamar|una\s+llamada)\b`,
    String.raw`\b(?:encargad[oa]|gerente|administrador(?:a)?|due[ñn][oa])\b`,
    String.raw`\b(?:queja|reclamo|inconformidad|p[eé]sim[oa]|terrible|estafa|molest[oa]|furios[oa]|groser[oa])\b`,
  ].join("|"),
  "i"
);

export function clientePideUnaPersona(textosDelCliente: readonly string[]): boolean {
  return textosDelCliente.some((t) => PIDE_PERSONA.test(t));
}
