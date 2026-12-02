import { withAuth } from "@/lib/api";
import { filasExport, htmlExport, pdfExport } from "@/server/exportar-pedidos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Cenas confirmadas para cocina: página HTML o, con ?formato=pdf, un PDF descargable. */
export const GET = withAuth(async (session, req: Request) => {
  const filas = await filasExport(session.organizationId);
  const hoy = new Date().toISOString().slice(0, 10);
  if (new URL(req.url).searchParams.get("formato") === "pdf") {
    const pdf = await pdfExport(filas, new Date());
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "cache-control": "no-store",
        "content-disposition": `attachment; filename="cenas-confirmadas-${hoy}.pdf"`,
      },
    });
  }
  return new Response(htmlExport(filas, new Date()), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
});
