import { withAuth } from "@/lib/api";
import { aprenderDeLaOrganizacion } from "@/server/cerebro/aprendizajes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** «Aprender ahora»: revisa ya lo que escribió el equipo. */
export const POST = withAuth(async (session) => {
  const nuevos = await aprenderDeLaOrganizacion(session.organizationId);
  return Response.json({ nuevos });
});
