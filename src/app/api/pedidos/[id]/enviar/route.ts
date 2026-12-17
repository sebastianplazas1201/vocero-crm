import { apiError, withAuth } from "@/lib/api";
import { enviarPedido } from "@/server/pedidos";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Envía al cliente la confirmación de un pedido que quedó guardado sin enviar. */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const j = (await req.json().catch(() => null)) as { conversationId?: unknown } | null;
  const conversationId = typeof j?.conversationId === "string" ? j.conversationId : undefined;
  const r = await enviarPedido(session.organizationId, id, conversationId);
  if (!r.ok) return apiError(409, "no_enviado", r.error);
  return Response.json({ ok: true });
});
