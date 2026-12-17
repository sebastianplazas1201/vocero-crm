/**
 * «Que Ana responda» — cuando una persona del equipo le pide a Ana que retome
 * un chat, su respuesta puede llegar aunque el cliente haya escrito hace más
 * de 30 min (lo normal es bloquearla: sería un seguimiento sin horario).
 *
 * Vive en memoria del proceso (un solo contenedor) y caduca sola: si Ana no
 * responde en 10 min, el permiso se pierde y todo vuelve a la regla normal.
 */
const VIGENCIA_MS = 10 * 60_000;

type Registro = Map<string, number>;
const g = globalThis as typeof globalThis & { __anaPedidaPorEquipo?: Registro };
const registro: Registro = (g.__anaPedidaPorEquipo ??= new Map());

export function marcarPedidaPorEquipo(conversationId: string, ahora = Date.now()): void {
  registro.set(conversationId, ahora + VIGENCIA_MS);
}

/** ¿El equipo pidió que Ana responda en este chat hace poco? */
export function pedidaPorEquipo(conversationId: string, ahora = Date.now()): boolean {
  const hasta = registro.get(conversationId);
  if (!hasta) return false;
  if (hasta < ahora) {
    registro.delete(conversationId);
    return false;
  }
  return true;
}

/** Cuándo se pulsó el botón, si sigue vigente. */
export function pedidaDesde(conversationId: string, ahora = Date.now()): Date | null {
  return pedidaPorEquipo(conversationId, ahora) ? new Date(registro.get(conversationId)! - VIGENCIA_MS) : null;
}

/**
 * Nea descarta los mensajes cuyo id ya leyó («dedup: … ya leí — quedan 0»). Si
 * el equipo le pide retomar, el mismo mensaje debe viajar con otro id. Sale del
 * despacho para que un reintento del MISMO despacho no lo duplique.
 */
export function comoMensajesNuevos<T extends { id: string }>(mensajes: readonly T[], dispatchId: string): T[] {
  return mensajes.map((m) => ({ ...m, id: `${m.id}:${dispatchId}` }));
}

/** Chats donde el equipo pidió a Ana responder y el permiso sigue vigente. */
export function conversacionesPedidas(ahora = Date.now()): string[] {
  return [...registro.keys()].filter((id) => pedidaPorEquipo(id, ahora));
}
