/**
 * Coincidencia de búsqueda tolerante, compartida por Bandeja y Contactos.
 *
 * Dos reglas nacidas de uso real:
 * 1. Sin acentos ni mayúsculas — "jose" encuentra a "José".
 * 2. El teléfono se compara por DÍGITOS: la UI lo pinta "+52 555 000 1234" y
 *    la BD lo guarda "525550001234", así que teclear el número tal como se ve
 *    (o pegarlo con espacios/guiones/paréntesis) no encontraba nada.
 */

const DIACRITICS = /[̀-ͯ]/g;

export function normalizeText(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(DIACRITICS, "");
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * Mínimo de dígitos para tratar la consulta como teléfono: un "1" suelto
 * emparejaría con medio directorio.
 */
const MIN_PHONE_DIGITS = 3;

export function matchesQuery(
  query: string,
  fields: { text?: (string | null | undefined)[]; phone?: string | null }
): boolean {
  const q = normalizeText(query.trim());
  if (!q) return true;

  const inText = (fields.text ?? []).some(
    (value) => value != null && normalizeText(value).includes(q)
  );
  if (inText) return true;

  const queryDigits = digitsOnly(query);
  if (queryDigits.length < MIN_PHONE_DIGITS || !fields.phone) return false;
  return digitsOnly(fields.phone).includes(queryDigits);
}

/** Letras mínimas para buscar dentro de los mensajes: con menos, sale media bandeja. */
export const MIN_BUSQUEDA_MENSAJES = 3;

export const terminos = (query: string): string[] =>
  normalizeText(query).split(/\s+/).filter(Boolean).slice(0, 6);

/** Dónde empieza cada palabra buscada (solo al inicio de palabra: «ana» no es «mañana»). */
function posiciones(texto: string, query: string): [number, number][] {
  const base = normalizeText(texto);
  // Si al normalizar cambió el largo, las posiciones ya no sirven.
  if (base.length !== texto.length) return [];
  const salida: [number, number][] = [];
  for (const t of terminos(query)) {
    for (let i = base.indexOf(t); i >= 0; i = base.indexOf(t, i + t.length)) {
      if (i === 0 || !/[a-z0-9]/.test(base[i - 1]!) || !/^[a-z0-9]/.test(t)) salida.push([i, i + t.length]);
    }
  }
  return salida.sort((a, b) => a[0] - b[0]);
}

/** El pedazo del texto donde aparece lo buscado, para caber en un renglón. */
export function fragmentoCon(original: string, query: string, largo = 120): string {
  const texto = original.normalize("NFC").replace(/\s+/g, " ").trim();
  const primera = posiciones(texto, query)[0]?.[0] ?? 0;
  if (primera <= 18) return texto.length > largo ? `${texto.slice(0, largo).trimEnd()}…` : texto;
  const corte = texto.lastIndexOf(" ", primera - 10) + 1;
  const pedazo = texto.slice(corte, corte + largo).trimEnd();
  return `…${pedazo}${corte + largo < texto.length ? "…" : ""}`;
}

/** El texto partido en lo que coincide y lo que no, para pintarlo. */
export function resaltar(texto: string, query: string): { texto: string; coincide: boolean }[] {
  const partes: { texto: string; coincide: boolean }[] = [];
  let hasta = 0;
  for (const [a, b] of posiciones(texto, query)) {
    if (a < hasta) continue;
    if (a > hasta) partes.push({ texto: texto.slice(hasta, a), coincide: false });
    partes.push({ texto: texto.slice(a, b), coincide: true });
    hasta = b;
  }
  if (hasta < texto.length) partes.push({ texto: texto.slice(hasta), coincide: false });
  return partes;
}
