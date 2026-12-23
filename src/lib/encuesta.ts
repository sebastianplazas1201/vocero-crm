import { primerNombre } from "@/lib/respuestas-rapidas";

/**
 * La encuesta de satisfacción que se envía cuando el pedido quedó pagado al
 * 100 % y ya se entregó. Una sola pregunta con tres botones; el comentario es
 * opcional. Aquí vive lo que comparten el servidor, la pantalla y el Excel.
 */

export const CALIFICACIONES = [
  { valor: "excelente", rotulo: "Excelente" },
  { valor: "buena", rotulo: "Buena" },
  { valor: "por_mejorar", rotulo: "Por mejorar" },
] as const;
export type Satisfaccion = (typeof CALIFICACIONES)[number]["valor"];

export const rotuloDe = (s: string | null | undefined): string | null =>
  CALIFICACIONES.find((c) => c.valor === s)?.rotulo ?? null;

/** Con la ventana de 24 h cerrada, la encuesta sale con esta plantilla de Meta. */
export const PLANTILLA_ENCUESTA = "encuesta_cena_navidena";
export const CUERPO_PLANTILLA_ENCUESTA =
  "Hola {{1}}, te escribimos de Gatos Restaurante. Confirmamos que recibimos el pago completo de tu cena por {{2}} y que ya fue entregada. ¡Gracias por elegirnos! ¿Cómo calificas tu experiencia?";

/** La misma, con la imagen de Gatos arriba. Si está aprobada, se prefiere. */
export const PLANTILLA_ENCUESTA_IMAGEN = "encuesta_cena_con_imagen";
export const PIE_ENCUESTA = "Toca una opción, es solo un segundo";
export const CUERPO_PLANTILLA_IMAGEN =
  "*¡Gracias por elegirnos, {{1}}!*\n\nTu cena ya fue entregada y recibimos tu pago completo de *{{2}}*. Fue un gusto ser parte de tu celebración.\n\n*¿Cómo calificas tu experiencia?*";

/** «$202.500» */
const enPesos = (n: number) => "$" + Math.round(n).toLocaleString("es-CO");

export function variablesDeEncuesta(cliente: string, total: number): [string, string] {
  return [primerNombre(cliente) || "cliente", enPesos(total)];
}

/** El mismo texto por las dos vías: el cliente lee igual con ventana o sin ella. */
export function textoDeEncuesta(cliente: string, total: number): string {
  const v = variablesDeEncuesta(cliente, total);
  return CUERPO_PLANTILLA_IMAGEN.replace(/\{\{(\d)\}\}/g, (_m, i: string) => v[Number(i) - 1] ?? "");
}

/** WhatsApp muestra la imagen borrosa hasta que la tocan, si no tienen la descarga automática. */
export const TOCA_LA_IMAGEN = "_Toca la imagen para verla completa._";

/** La confirmación final es otro documento: el número del pedido con «-F». */
export const numeroFinal = (numero: string) => `${numero}-F`;

export function textoDeConfirmacionFinal(numero: string, cliente: string, total: number): string {
  const [nombre, monto] = variablesDeEncuesta(cliente, total);
  return `*Pago completo, ${nombre}.*\n\nEsta es tu confirmación final *N.º ${numeroFinal(numero)}*: recibimos *${monto}* y no tienes saldo pendiente.\n\n${TOCA_LA_IMAGEN}`;
}

/**
 * El abono que muestra la confirmación ORIGINAL. Al terminar de pagar, el
 * pedido pasa a abono = total, pero la original sigue diciendo lo que decía;
 * el pago completo va en la confirmación final.
 */
export function abonoOriginal(p: { total: number; abono: number; abonoInicial: number | null }): number {
  return p.total > 0 && p.abono >= p.total && p.abonoInicial !== null ? p.abonoInicial : p.abono;
}

/** Qué abono queda como «el primero» al guardar un cambio. */
export function siguienteAbonoInicial(
  antes: { total: number; abono: number; abonoInicial: number | null },
  despues: { total: number; abono: number }
): number | null {
  if (despues.total <= 0 || despues.abono < despues.total) return null;
  if (antes.abono >= antes.total) return antes.abonoInicial;
  return antes.abono > 0 ? antes.abono : null;
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Solo el rótulo exacto: «excelente, ¿y para el 31 hay cupo?» no es una calificación. */
export function calificacionDe(texto: string): Satisfaccion | null {
  const t = norm(texto);
  return CALIFICACIONES.find((c) => norm(c.rotulo) === t)?.valor ?? null;
}

const CORTESIA = /^(ok|okey|vale|listo|si|no|bueno|dale|perfecto|(muchas |mil )?gracias( a ustedes| igualmente)?|igualmente|con gusto|hola|buen[ao]s? (dias?|tardes?|noches?))$/;

/** Lo que escribe después de calificar cuenta como comentario, salvo cortesías y preguntas. */
export function esComentario(texto: string): boolean {
  const t = norm(texto);
  return t.length >= 3 && !/[?¿]/.test(texto) && !CORTESIA.test(t);
}

export function respuestaACalificacion(s: Satisfaccion): string {
  return s === "por_mejorar"
    ? "Lamentamos que no todo haya salido como esperabas. ¿Qué podemos mejorar? Escríbenos por aquí y el equipo lo lee."
    : "¡Gracias por tu calificación! Si quieres dejarnos un comentario, escríbelo por aquí.";
}

export const RESPUESTA_A_COMENTARIO = "Gracias por contarnos. Tu comentario ya quedó con el equipo.";
