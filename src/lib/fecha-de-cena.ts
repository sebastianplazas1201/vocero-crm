/**
 * La fecha de entrega se acuerda ANTES de dar los datos de pago.
 *
 * El 23 de diciembre Ana le dio la llave a un cliente sin haber hablado nunca
 * de la fecha, y él pagó. Como una instrucción se puede saltar, esto se
 * comprueba aquí, sobre el texto que está por salir.
 */

/**
 * Las cenas de 2026 se cerraron el 25 de diciembre: Ana no ofrece ni cobra
 * pedidos nuevos. Para reabrir: `CENAS_NAVIDENAS=abiertas` en el entorno, y
 * poner al día FECHA_CON_CUPO y las instrucciones de Ana.
 */
export function cenasCerradas(): boolean {
  return process.env.CENAS_NAVIDENAS?.trim().toLowerCase() !== "abiertas";
}

/** La única fecha con cupo. Al cambiarla, cambiar también las instrucciones de Ana. */
export const FECHA_CON_CUPO = "31 de diciembre";
const DIA = "31";

export type LineaFecha = { quien: "CLIENTE" | "ANA" | "EQUIPO" | "PLANTILLA"; texto: string };

const plano = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** «del 26 al 31», «24 y 31», «el 24 o el 31»: varias fechas, no es un acuerdo. */
const VARIAS = new RegExp(String.raw`\b(?:2\d|30)\s*(?:de\s+dic\w*\s*)?(?:al|a|y|o|u|hasta|-|,|/)\s*(?:el\s+)?${DIA}\b`);
const CON_CUPO = new RegExp(
  String.raw`\b(?:el|dia|para|al|del)\s+${DIA}\b(?!\s*(?:#|-\s*\d))|\b${DIA}\s*(?:de\s+)?dic|\b${DIA}\s*[/-]\s*12\b|^\W*${DIA}\W*$|\bfin de ano\b|\bano nuevo\b|\btreinta y uno\b`
);
const OTRA = /\b(?:el|dia|para)\s+(?:[1-9]|[12]\d|30)\b(?!\s*(?:personas?|platos?|cenas?|#|:))|\b(?:[1-9]|[12]\d|30)\s*(?:de\s+)?dic|^\W*(?:1\d|2\d|30)\W*$|\bnochebuena\b/;
const NEGATIVA = /^\W*(?:no|nop|tampoco|imposible|que pesar|ninguna)\b/;

function menciona(texto: string): "cupo" | "otra" | null {
  // Lo que se ve en una imagen (la fecha de un comprobante) no es una respuesta.
  if (texto.startsWith("[imagen")) return null;
  const t = plano(texto);
  if (VARIAS.test(t)) return "otra";
  if (CON_CUPO.test(t)) return "cupo";
  return OTRA.test(t) ? "otra" : null;
}

/**
 * ¿El cliente ya sabe y aceptó que su cena es para la fecha con cupo? Sí
 * cuando él la dijo, o cuando se la dijimos y siguió adelante sin pedir otra.
 */
export function fechaAcordada(lineas: LineaFecha[]): boolean {
  let acordada = false;
  let dicha = false;
  for (const l of lineas) {
    const m = menciona(l.texto);
    if (l.quien !== "CLIENTE") {
      if (m === "cupo") dicha = true;
      continue;
    }
    if (m === "cupo") acordada = true;
    else if (m === "otra") acordada = dicha = false;
    else if (dicha && !l.texto.startsWith("[")) {
      if (NEGATIVA.test(plano(l.texto))) dicha = false;
      else acordada = true;
    }
  }
  return acordada;
}

export function esChatDeCenas(lineas: LineaFecha[]): boolean {
  return lineas.some((l) => /\bcenas?\b|navide/.test(plano(l.texto)));
}

const DATO_DE_PAGO = /@?\s*pla\s*283|311[\s.-]*204[\s.-]*9855/i;
const FRASE_DE_PAGO = /pla\s*283|311[\s.-]*204[\s.-]*9855|bre-?b|\bllave\b|\babon\w*|\bsaldo\b|\bcomprobante\b|\bpag(?:o|os|ar|as|a|ues?|ado)\b|\btransfer\w*|\bnequi\b/i;

/** «Recibido, gracias», «ya vi el comprobante»: el cliente ya pagó, aunque Ana olvide la marca [[PAGO]]. */
const ACUSE = /\brecibid[oa]\b|\b(?:ya\s+)?(?:vi|veo|llego|recibimos|recibi)\b[^.]{0,30}\b(?:comprobante|abono|pago)\b/;

export function daDatosDePago(texto: string): boolean {
  return DATO_DE_PAGO.test(texto);
}

export const PREGUNTA_FECHA = `Antes del abono, confirmemos la fecha: para las cenas navideñas solo nos queda cupo para el *${FECHA_CON_CUPO}*. ¿Te sirve esa fecha?`;
export const PREGUNTA_FECHA_TRAS_PAGO = `Una cosa importante: para las cenas navideñas solo nos queda cupo para el *${FECHA_CON_CUPO}*. ¿Tu cena es para esa fecha?`;
export const ALERTA_PAGO_SIN_FECHA = `Envió un pago SIN fecha acordada: solo hay cupo para el ${FECHA_CON_CUPO}. No confirmes el pedido hasta que acepte la fecha`;

/** Quita las frases que hablan del pago o de una fecha sin cupo, y las preguntas (solo debe quedar la de la fecha). */
function sinFrasesDePago(texto: string, quitar?: (frase: string) => boolean): string {
  return texto
    .split(/\n+/)
    .map((p) =>
      p
        .split(/(?<=[.!?])\s+(?=[¿¡A-ZÁÉÍÓÚÑ*])/)
        .filter((f) => !FRASE_DE_PAGO.test(f) && !f.includes("?") && menciona(f) !== "otra" && !quitar?.(f))
        .join(" ")
        .trim()
    )
    .filter(Boolean)
    .join("\n\n");
}

export type RevisionFecha = { texto: string; alerta: string | null; retenido: boolean };

/**
 * Última puerta antes de que salga un mensaje de Ana.
 * - Da los datos de pago sin fecha acordada: salen las demás frases y la pregunta por la fecha.
 * - Los da con la fecha acordada pero no la nombra: se le agrega.
 * - El cliente envió el comprobante y nunca se acordó: se le pregunta y se avisa al equipo.
 */
export function revisarFecha(texto: string, marcaPago: boolean, lineas: LineaFecha[]): RevisionFecha {
  const igual = { texto, alerta: null, retenido: false };
  const datos = daDatosDePago(texto);
  const pago = marcaPago || (datos && ACUSE.test(plano(texto)));
  if ((!datos && !pago) || !esChatDeCenas([...lineas, { quien: "ANA", texto }])) return igual;
  const nombrada = menciona(texto) === "cupo";
  if (fechaAcordada(lineas)) {
    return datos && !pago && !nombrada ? { ...igual, texto: `Tu cena queda para el *${FECHA_CON_CUPO}*.\n\n${texto}` } : igual;
  }
  if (pago) {
    return {
      texto: nombrada ? texto : [texto, PREGUNTA_FECHA_TRAS_PAGO].filter(Boolean).join("\n\n"),
      alerta: ALERTA_PAGO_SIN_FECHA,
      retenido: false,
    };
  }
  return { texto: [sinFrasesDePago(texto), PREGUNTA_FECHA].filter(Boolean).join("\n\n"), alerta: null, retenido: true };
}

export const CENAS_CERRADAS_TEXTO =
  "Las cenas navideñas de este año ya están cerradas y no estamos recibiendo más pedidos. Si ya tienes una reservada con nosotros, cuéntame a nombre de quién quedó y el equipo la revisa.\n\nEl restaurante sigue atendiendo: con gusto te comparto la carta o te ayudo a reservar una mesa.";
export const ALERTA_PAGO_CENAS_CERRADAS =
  "Envió un pago y no tiene pedido en el CRM, con las cenas CERRADAS: busca si reservó por el otro número; si no, hay que devolverle el dinero";

/** Archivos y listas que solo sirven para armar una cena nueva. */
const ES_DE_CENAS = /menu-?\s*cenas|proteina|acompanamiento|salsa/;
export function esRecursoDeCenas(nombre: string): boolean {
  return ES_DE_CENAS.test(plano(nombre));
}

/** «Nos queda cupo para el 31», «¿te sirve esa fecha?», «¿qué proteína prefieres?». */
const OFRECE =
  /\b(?:queda|quedan|tenemos|hay|tengo)\s+(?:\w+\s+)?(?:cupos?|disponibilidad)\b|\b(?:apart|separ|reserv)(?:ar|amos|as|es|emos)\s+(?:tu|la|una)\s+cena\b|\bte\s+sirve\s+(?:esa\s+fecha|el\s+\W*31)|\b(?:que|cual)\s+(?:proteina|salsa|acompanamientos?)\b/;
const NIEGA = /\b(?:no|ya no|tampoco|sin|nunca)\b/;
/** El restaurante sigue abierto: una mesa o un almuerzo sí se ofrecen. */
const DEL_RESTAURANTE = /\b(?:mesas?|almuerz\w*|almorzar|carta)\b/;
/** Preguntó por una cena y ahora va en una mesa, un almuerzo o la carta: esos pagos sí proceden. */
function hablaDelRestaurante(texto: string, lineas: LineaFecha[]): boolean {
  const t = plano(texto);
  if (/\bcenas?\b|navide/.test(t)) return false;
  return DEL_RESTAURANTE.test([t, ...lineas.slice(-6).filter((l) => l.quien === "CLIENTE").map((l) => plano(l.texto))].join("\n"));
}
function ofreceCena(texto: string): boolean {
  return plano(texto)
    .split(/(?<=[.!?\n])\s*/)
    .some((f) => OFRECE.test(f) && !NIEGA.test(f) && !DEL_RESTAURANTE.test(f));
}

/**
 * Última puerta con las cenas cerradas: no sale el menú, ni un cupo, ni la
 * llave para una cena nueva. `tienePedido`: el cliente ya tiene su cena y
 * puede pagar el saldo; a él solo se le frena que arme otra.
 */
export function revisarCierre(
  texto: string,
  marcas: { pago: boolean; pideCena: boolean },
  lineas: LineaFecha[],
  tienePedido: boolean
): RevisionFecha {
  const igual = { texto, alerta: null, retenido: false };
  const datos = daDatosDePago(texto);
  const deCenas = marcas.pideCena || esChatDeCenas([...lineas, { quien: "ANA", texto }]);
  if (!deCenas || (!marcas.pideCena && hablaDelRestaurante(texto, lineas))) return igual;
  if (!tienePedido && (marcas.pago || (datos && ACUSE.test(plano(texto))))) {
    return { ...igual, alerta: ALERTA_PAGO_CENAS_CERRADAS };
  }
  if (marcas.pideCena || ofreceCena(texto)) return { texto: CENAS_CERRADAS_TEXTO, alerta: null, retenido: true };
  if (datos && !tienePedido) {
    const resto = sinFrasesDePago(texto, (f) => /\bcenas?\b|\btotal\b|\d{2,3}\.\d{3}/.test(plano(f)));
    return { texto: [resto, CENAS_CERRADAS_TEXTO].filter(Boolean).join("\n\n"), alerta: null, retenido: true };
  }
  return igual;
}

/** Para el contexto de Ana, siempre, mientras estén cerradas. */
export const AVISO_CENAS_CERRADAS = `CENAS NAVIDEÑAS: CERRADAS. Ya no se reciben pedidos de cenas este año, tampoco para el 31 de diciembre. Esto manda sobre lo que se haya dicho antes en el chat, aunque TÚ hayas ofrecido el 31 o el pedido esté a medias: discúlpate con amabilidad y dilo claro. No des precios, menú, llave ni Nequi para una cena nueva.
Quien YA reservó (por aquí o por el otro número) conserva su cena: nunca le digas que no hay cupo ni que está cerrado. Si no ves su pedido, pide el nombre de la reserva y usa [[ALERTA: dice que ya reservó, buscar pedido]]. Si quiere agregar personas o platos, lo decide el equipo: usa [[ALERTA: quiere agregar a su pedido]].
El RESTAURANTE sigue en operación normal: carta, reserva de mesas y domicilios del día. «El menú» es la carta del restaurante. No abre el 25 de diciembre ni el 1 de enero.`;

/** Para el contexto de Ana, mientras la fecha no esté acordada. */
export const AVISO_SIN_FECHA = `FECHA DE ENTREGA: TODAVÍA NO ESTÁ ACORDADA EN ESTE CHAT.
Si el cliente quiere una cena navideña, tu siguiente mensaje debe decirle que solo queda cupo para el ${FECHA_CON_CUPO} y preguntarle si le sirve, antes de seguir con el pedido. No des la llave ni el Nequi, ni pidas el abono, hasta que acepte esa fecha.
Si pide otro día («el 24», «mañana», «hoy»), eso se entiende: NO digas que no entendiste la fecha. Dile con amabilidad que ese día está agotado y ofrécele el ${FECHA_CON_CUPO}. Si ya pagó y no le sirve, dile que el equipo le escribe para la devolución y usa [[ALERTA: pagó y no le sirve la fecha]].`;
