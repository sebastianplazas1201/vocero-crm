import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { cerrarPedidoDeContacto } from "@/server/pedidos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const cuerpo = z.object({ conversationId: z.string().max(64).optional(), enviar: z.boolean() });

/** Marca el pedido como entregado y, con `enviar`, le manda la encuesta al cliente. */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;
  const r = await cerrarPedidoDeContacto(session.organizationId, id, body.data);
  if (!r.ok) return apiError(r.status, "no_enviado", r.error);
  return Response.json({ ok: true });
});
