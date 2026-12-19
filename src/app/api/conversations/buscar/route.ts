import { withAuth } from "@/lib/api";
import { buscarEnChats } from "@/server/inbox/buscar";

export const dynamic = "force-dynamic";

/** Chats donde aparece lo buscado: en un mensaje, una imagen o una factura. */
export const GET = withAuth(async (session, req: Request) => {
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 100);
  return Response.json({ hallazgos: await buscarEnChats(session.organizationId, q) });
});
