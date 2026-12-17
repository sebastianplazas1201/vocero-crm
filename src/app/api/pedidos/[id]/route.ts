import { apiError, parseBody, withAuth } from "@/lib/api";
import { borrarPedido, edicionPedidoSchema, editarPedido, PedidoError } from "@/server/pedidos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Edita el pedido y los clientes ligados. No le escribe al cliente. */
export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, edicionPedidoSchema);
  if (!body.ok) return body.response;
  try {
    return Response.json({ pedido: await editarPedido(session.organizationId, id, body.data) });
  } catch (err) {
    if (err instanceof PedidoError) return apiError(err.status, err.code, err.message);
    throw err;
  }
});

export const DELETE = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  try {
    await borrarPedido(session.organizationId, id);
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof PedidoError) return apiError(err.status, err.code, err.message);
    throw err;
  }
});
