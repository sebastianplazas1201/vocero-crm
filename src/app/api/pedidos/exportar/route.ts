import { withAuth } from "@/lib/api";
import { filasExport, htmlExport } from "@/server/exportar-pedidos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Cenas confirmadas para cocina: HTML imprimible (o descargable con ?descargar=1). */
export const GET = withAuth(async (session, req: Request) => {
  const html = htmlExport(await filasExport(session.organizationId), new Date());
  const descargar = new URL(req.url).searchParams.has("descargar");
  const hoy = new Date().toISOString().slice(0, 10);
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      ...(descargar ? { "content-disposition": `attachment; filename="cenas-confirmadas-${hoy}.html"` } : {}),
    },
  });
});
