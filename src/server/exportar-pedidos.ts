import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { readMediaFile } from "@/server/whatsapp/media";
import { pesos } from "@/server/factura";

/**
 * Documento para cocina / producción: todas las cenas confirmadas (pedidos),
 * ordenadas por nombre del cliente, con un resumen arriba y la factura que se
 * le envió a cada uno. Es HTML listo para imprimir o guardar como PDF.
 */

export type FilaExport = {
  cliente: string;
  numero: string;
  telefono: string | null;
  celular: string | null;
  personas: number | null;
  lineas: string[];
  fechaEntrega: string | null;
  entrega: string | null;
  total: number;
  abono: number;
  imagen: string | null; // data URL
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function numeroDe(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const m = v.match(/\d+/);
    if (m) return Number(m[0]);
  }
  return null;
}

/** Celulares colombianos (3xx xxx xxxx) que el cliente escribió en el chat, sin repetir. */
export function celularesEnTextos(textos: string[]): string[] {
  const vistos = new Set<string>();
  for (const t of textos) {
    for (const m of t.matchAll(/(?<!\d)3\d{2}[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g)) {
      const n = m[0].replace(/\D/g, "");
      vistos.add(`${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`);
    }
  }
  return [...vistos];
}

/** «Cena navideña para 4 personas» → 4. */
export function personasDeLineas(lineas: string[]): number | null {
  for (const l of lineas) {
    const m = l.match(/(\d+)\s*(personas|platos|cenas)/i);
    if (m) return Number(m[1]);
  }
  return null;
}

export function ordenarPorCliente<T extends { cliente: string }>(filas: T[]): T[] {
  return [...filas].sort((a, b) => a.cliente.localeCompare(b.cliente, "es", { sensitivity: "base" }));
}

export function resumen(filas: FilaExport[]) {
  const porFecha = new Map<string, { cenas: number; personas: number }>();
  let domicilio = 0;
  for (const f of filas) {
    const k = f.fechaEntrega?.trim() || "Sin fecha";
    const r = porFecha.get(k) ?? { cenas: 0, personas: 0 };
    r.cenas += 1;
    r.personas += f.personas ?? 0;
    porFecha.set(k, r);
    if (f.entrega && !/recog/i.test(f.entrega)) domicilio += 1;
  }
  return {
    cenas: filas.length,
    personas: filas.reduce((s, f) => s + (f.personas ?? 0), 0),
    total: filas.reduce((s, f) => s + f.total, 0),
    abonos: filas.reduce((s, f) => s + f.abono, 0),
    domicilio,
    recoge: filas.length - domicilio,
    porFecha: [...porFecha.entries()].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true })),
  };
}

export function htmlExport(filas: FilaExport[], generado: Date): string {
  const r = resumen(filas);
  const fechaGen = generado.toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "long", timeStyle: "short" });
  const tarjetas = filas
    .map(
      (f, i) => `
<section class="pedido">
  <h2>${i + 1}. ${esc(f.cliente)}</h2>
  <p class="cel">Celular: <b>${esc(f.celular || f.telefono || "—")}</b></p>
  ${f.imagen ? `<img class="factura" src="${f.imagen}" alt="Factura de ${esc(f.cliente)}">` : `<p class="sin">Sin imagen de factura</p>`}
</section>`
    )
    .join("");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cenas confirmadas</title>
<style>
body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#111;margin:0 auto;max-width:900px;padding:16px;background:#fff}
h1{margin:0 0 4px;font-size:22px}.gen{color:#666;font-size:13px;margin:0 0 16px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:12px}
.stat{border:1px solid #ddd;border-radius:8px;padding:8px 10px}.stat b{display:block;font-size:20px}.stat span{font-size:12px;color:#555}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #eee;vertical-align:top}th{color:#555;font-weight:600;width:45%}
.pedido{border-top:2px solid #111;padding:14px 0;break-inside:avoid;page-break-inside:avoid}
.pedido h2{font-size:18px;margin:0 0 8px}.pedido small{color:#777;font-weight:400}
.cols{display:flex;gap:16px;flex-wrap:wrap}.datos{flex:1 1 300px}.cel{margin:0 0 8px;font-size:15px}.factura{display:block;width:100%;max-width:420px;object-fit:contain;border:1px solid #ddd;border-radius:6px}
h3{font-size:14px;margin:10px 0 4px}ul{margin:0;padding-left:18px;font-size:14px}.sin{color:#999;font-size:13px}
.imprimir{position:sticky;top:8px;float:right;padding:8px 14px;border-radius:8px;border:1px solid #111;background:#111;color:#fff;font-size:14px}
@media print{.imprimir{display:none}body{padding:0}}
</style></head><body>
<button class="imprimir" onclick="window.print()">Imprimir / PDF</button>
<h1>Cenas confirmadas</h1>
<p class="gen">Generado el ${esc(fechaGen)} · ordenado por cliente</p>
<div class="stats">
  <div class="stat"><b>${r.cenas}</b><span>cenas</span></div>
  <div class="stat"><b>${r.personas}</b><span>personas (platos)</span></div>
  <div class="stat"><b>${r.domicilio} / ${r.recoge}</b><span>domicilio / recoge</span></div>
  <div class="stat"><b>${pesos(r.total)}</b><span>total vendido</span></div>
  <div class="stat"><b>${pesos(r.abonos)}</b><span>abonos recibidos</span></div>
  <div class="stat"><b>${pesos(r.total - r.abonos)}</b><span>saldo por cobrar</span></div>
</div>
<table><tr><th>Fecha de entrega</th><th>Cenas</th><th>Personas</th></tr>
${r.porFecha.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.cenas}</td><td>${v.personas}</td></tr>`).join("")}
</table>
${tarjetas || "<p>Todavía no hay cenas confirmadas.</p>"}
</body></html>`;
}

export async function filasExport(organizationId: string): Promise<FilaExport[]> {
  const rows = await getDb()
    .select({ p: schema.pedido, telefono: schema.contact.phone, ficha: schema.contact.ficha })
    .from(schema.pedido)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.pedido.contactId))
    .where(eq(schema.pedido.organizationId, organizationId))
    .orderBy(asc(schema.pedido.cliente));
  const filas: FilaExport[] = [];
  for (const { p, telefono, ficha } of rows) {
    const f = (ficha ?? {}) as Record<string, unknown>;
    const textos = p.conversationId
      ? (
          await getDb()
            .select({ text: schema.message.text })
            .from(schema.message)
            .where(and(eq(schema.message.conversationId, p.conversationId), eq(schema.message.direction, "in")))
        ).map((m) => m.text ?? "")
      : [];
    const deFicha = typeof f.pedido_celular === "string" ? [f.pedido_celular] : [];
    const celulares = celularesEnTextos([...deFicha, ...textos]);
    const png = await readMediaFile(organizationId, p.imagenId).catch(() => null);
    filas.push({
      cliente: p.cliente,
      numero: p.numero,
      telefono: telefono ? `+${telefono}` : null,
      celular: celulares.length ? celulares.join(" / ") : null,
      personas: numeroDe(f.pedido_personas) ?? personasDeLineas(p.lineas),
      lineas: p.lineas,
      fechaEntrega: p.fechaEntrega,
      entrega: p.entrega,
      total: p.total,
      abono: p.abono,
      imagen: png ? `data:image/png;base64,${Buffer.from(png).toString("base64")}` : null,
    });
  }
  return ordenarPorCliente(filas);
}
