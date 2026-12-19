import { withAuth } from "@/lib/api";
import { anaRespondeAhora } from "@/server/dispatch/ana-responde";
import { publish } from "@/server/events/bus";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const MENSAJE: Record<string, string> = {
  respondiendo: "Ana está leyendo el chat y responde en unos segundos.",
  sin_mensajes: "Ana quedó activa. El cliente todavía no ha escrito nada para responder.",
  solo_audio: "Ana quedó activa, pero lo pendiente es una nota de voz que no se pudo transcribir: escúchala tú.",
  ventana_cerrada: "Ana quedó activa, pero pasaron más de 24 h desde el último mensaje del cliente: WhatsApp solo deja escribir con plantilla.",
  apagada: "El agente está apagado (Agente → interruptor) o el despacho no está configurado.",
  no_existe: "Conversación no encontrada.",
};

/** «Que Ana responda»: reactiva a Ana en el chat y le entrega lo que el cliente dejó sin respuesta. */
export const POST = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const r = await anaRespondeAhora(session.organizationId, id);
  publish(session.organizationId, { type: "conversation.updated", data: { conversation: { id } } });
  const status = r.estado === "no_existe" ? 404 : r.estado === "apagada" ? 409 : 200;
  return Response.json({ ...r, mensaje: MENSAJE[r.estado] }, { status });
});
