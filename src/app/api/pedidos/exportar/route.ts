import { withAuth } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { excelExport } from "@/server/excel-pedidos";
import { filasExport, htmlExport, pdfExport } from "@/server/exportar-pedidos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Cenas confirmadas para cocina: página HTML o, con ?formato=pdf, un PDF
 * descargable. Con ?formato=excel, el libro para auditar factura por factura.
 */
export const GET = withAuth(async (session, req: Request) => {
  const formato = new URL(req.url).searchParams.get("formato");
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
  const filas = await filasExport(session.organizationId, { conImagen: formato !== "excel" });
  if (formato === "excel") {
    const excel = await excelExport(filas, new Date(), getEnv().APP_BASE_URL.replace(/\/$/, ""));
    return new Response(new Uint8Array(excel), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "cache-control": "no-store",
        "content-disposition": `attachment; filename="auditoria-pedidos-${hoy}.xlsx"`,
      },
    });
  }
  if (formato === "pdf") {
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
