import { desc } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import type { CierreDto } from "@/lib/types";

/**
 * Cómo van los pedidos de cada cliente, para su tarjeta del pipeline: si no
 * debe nada, si se entregaron y su última calificación.
 */
export async function cierrePorContacto(organizationId: string): Promise<Map<string, Omit<CierreDto, "prueba">>> {
  const db = getDb();
  const pedidos = await db
    .select({
      id: schema.pedido.id,
      contactId: schema.pedido.contactId,
      total: schema.pedido.total,
      abono: schema.pedido.abono,
      entregadoAt: schema.pedido.entregadoAt,
      encuestaAt: schema.pedido.encuestaAt,
      satisfaccion: schema.pedido.satisfaccion,
    })
    .from(schema.pedido)
    .where(scoped(schema.pedido.organizationId, organizationId))
    .orderBy(desc(schema.pedido.satisfaccionAt), desc(schema.pedido.createdAt));
  const ligados = await db
    .select({ pedidoId: schema.pedidoContacto.pedidoId, contactId: schema.pedidoContacto.contactId })
    .from(schema.pedidoContacto)
    .where(scoped(schema.pedidoContacto.organizationId, organizationId));
  const suyos = new Map<string, typeof pedidos>();
  for (const p of pedidos) {
    for (const c of new Set([p.contactId, ...ligados.filter((l) => l.pedidoId === p.id).map((l) => l.contactId)])) {
      suyos.set(c, [...(suyos.get(c) ?? []), p]);
    }
  }
  return new Map([...suyos].map(([c, ps]) => [c, resumirCierre(ps)]));
}

export function resumirCierre(
  pedidos: readonly { total: number; abono: number; entregadoAt: Date | null; encuestaAt: Date | null; satisfaccion: CierreDto["satisfaccion"] }[]
): Omit<CierreDto, "prueba"> {
  return {
    pagado: pedidos.every((p) => p.total > 0 && p.abono >= p.total),
    entregado: pedidos.every((p) => p.entregadoAt !== null),
    encuestaPendiente: pedidos.some((p) => p.encuestaAt !== null && !p.satisfaccion),
    satisfaccion: pedidos.find((p) => p.satisfaccion)?.satisfaccion ?? null,
  };
}
