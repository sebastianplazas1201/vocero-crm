import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { estadoIaDe, type EstadoIa } from "@/lib/ai/provider";
import { marcarAlerta, notaDelSistema } from "@/server/marcas-agente";
import { notificarAtencionHumana } from "@/server/push";

/** Un cliente que escribe cinco mensajes seguidos no son cinco avisos. */
export const SILENCIO_ENTRE_AVISOS_MS = 15 * 60_000;

const PREFIJO = "Ana no pudo responder";

export function motivoDeFalla(estado: EstadoIa): string {
  if (estado.activa) return `${PREFIJO} por una falla técnica: responde tú`;
  switch (estado.motivo) {
    case "token_invalido":
      return `${PREFIJO}: la llave de IA no sirve o venció. Responde tú y revisa Ajustes → IA`;
    case "sin_saldo":
      return `${PREFIJO}: la cuenta de IA no tiene saldo. Responde tú y revisa Ajustes → IA`;
    case "sin_configurar":
      return `${PREFIJO}: no hay llave de IA. Responde tú y revisa Ajustes → IA`;
  }
}

export function yaSeAviso(
  c: { alertaAt: Date | null; alertaMotivo: string | null },
  ahora: Date
): boolean {
  return (
    c.alertaAt != null &&
    (c.alertaMotivo ?? "").startsWith(PREFIJO) &&
    ahora.getTime() - c.alertaAt.getTime() < SILENCIO_ENTRE_AVISOS_MS
  );
}

/**
 * Ana falló (llave vencida, proveedor caído…) y el cliente quedó sin respuesta:
 * alerta en la bandeja, nota con el motivo real y push al equipo. No pausa la
 * IA: cuando la falla se arregle, Ana sigue con el próximo mensaje.
 */
export async function avisarFallaTecnica(organizationId: string, conversationId: string): Promise<void> {
  const [conv] = await getDb()
    .select({ alertaAt: schema.conversation.alertaAt, alertaMotivo: schema.conversation.alertaMotivo })
    .from(schema.conversation)
    .where(eq(schema.conversation.id, conversationId))
    .limit(1);
  if (!conv || yaSeAviso(conv, new Date())) return;
  const motivo = motivoDeFalla(await estadoIaDe(organizationId));
  console.warn(`[bot] falla técnica en ${conversationId}: ${motivo}`);
  await marcarAlerta(organizationId, conversationId, motivo);
  await notaDelSistema(organizationId, conversationId, `⚠️ ${motivo}.`).catch(() => {});
  void notificarAtencionHumana(organizationId, conversationId, motivo);
}
