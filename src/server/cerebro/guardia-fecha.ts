import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { cenasCerradas, daDatosDePago, esChatDeCenas, esRecursoDeCenas, fechaAcordada, revisarCierre, revisarFecha } from "@/lib/fecha-de-cena";
import type { Marcas } from "@/server/marcas-agente";
import { lineasDeConversacion, type LineaChat } from "@/server/cerebro/contexto";

/** Con un pedido ya confirmado, la fecha es la del pedido: puede ser otra (los del 24) y solo falta el saldo. */
async function tienePedido(organizationId: string, conversationId: string): Promise<boolean> {
  const db = getDb();
  const { conversation, pedido, pedidoContacto } = schema;
  const esta = and(eq(conversation.organizationId, organizationId), eq(conversation.id, conversationId));
  // Suyo, o de otro cliente que lo compartió con él.
  const [propio, compartido] = await Promise.all([
    db
      .select({ id: pedido.id })
      .from(conversation)
      .innerJoin(pedido, and(eq(pedido.contactId, conversation.contactId), eq(pedido.organizationId, organizationId)))
      .where(esta)
      .limit(1),
    db
      .select({ id: pedidoContacto.pedidoId })
      .from(conversation)
      .innerJoin(
        pedidoContacto,
        and(eq(pedidoContacto.contactId, conversation.contactId), eq(pedidoContacto.organizationId, organizationId))
      )
      .where(esta)
      .limit(1),
  ]);
  return propio.length > 0 || compartido.length > 0;
}

/** Revisa y corrige, en el sitio, un mensaje de Ana que está por salir. Ver `fecha-de-cena.ts`. */
export async function aplicarGuardiaDeFecha(
  organizationId: string,
  conversationId: string,
  marcas: Pick<Marcas, "texto" | "pago" | "alertas" | "recursos" | "listas">
): Promise<void> {
  if (cenasCerradas()) {
    const pideLista = (l: Marcas["listas"][number]) => esRecursoDeCenas("nombre" in l ? l.nombre : l.cuerpo);
    const pideCena = marcas.recursos.some(esRecursoDeCenas) || marcas.listas.some(pideLista);
    marcas.recursos = marcas.recursos.filter((r) => !esRecursoDeCenas(r));
    marcas.listas = marcas.listas.filter((l) => !pideLista(l));
    if (!marcas.texto && !pideCena && !marcas.pago) return;
    const [lineas, conPedido] = await Promise.all([
      lineasDeConversacion(organizationId, conversationId, 300),
      tienePedido(organizationId, conversationId),
    ]);
    const r = revisarCierre(marcas.texto, { pago: marcas.pago, pideCena }, lineas, conPedido);
    if (r.retenido) console.info(`[bot] cena nueva retenida en ${conversationId}: las cenas están cerradas`);
    marcas.texto = r.texto;
    if (r.alerta) marcas.alertas.push(r.alerta);
    return;
  }
  if (!marcas.pago && !daDatosDePago(marcas.texto)) return;
  if (await tienePedido(organizationId, conversationId)) return;
  const lineas = await lineasDeConversacion(organizationId, conversationId, 300);
  const r = revisarFecha(marcas.texto, marcas.pago, lineas);
  if (r.retenido) console.info(`[bot] datos de pago retenidos en ${conversationId}: falta acordar la fecha`);
  marcas.texto = r.texto;
  if (r.alerta) marcas.alertas.push(r.alerta);
}

/** ¿Hay que recordarle a Ana que falta la fecha? */
export async function faltaLaFecha(organizationId: string, conversationId: string, lineas: LineaChat[]): Promise<boolean> {
  if (cenasCerradas() || !esChatDeCenas(lineas) || fechaAcordada(lineas)) return false;
  return !(await tienePedido(organizationId, conversationId));
}
