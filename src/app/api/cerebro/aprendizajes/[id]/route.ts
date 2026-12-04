import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { decidirAprendizaje } from "@/server/cerebro/aprendizajes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const body = z.object({
  decision: z.enum(["aprobar", "descartar"]),
  pregunta: z.string().trim().max(500).optional(),
  respuesta: z.string().trim().max(4000).optional(),
});

export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const b = await parseBody(req, body);
  if (!b.ok) return b.response;
  const ok = await decidirAprendizaje(session.organizationId, id, b.data.decision, b.data);
  if (!ok) return apiError(404, "not_found", "Sugerencia no encontrada o ya decidida");
  return Response.json({ ok: true });
});
