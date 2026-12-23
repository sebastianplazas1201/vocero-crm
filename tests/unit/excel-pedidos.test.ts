import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { excelExport, fechaDeEntrega, porRevisar } from "@/server/excel-pedidos";
import type { FilaPedido } from "@/server/exportar-pedidos";

const HOY = new Date("2026-12-19T15:00:00Z");
const fila = (id: string, o: Partial<FilaPedido> = {}): FilaPedido => ({
  id, contactId: `c_${id}`, creado: new Date("2026-12-10T15:00:00Z"), enviado: true, otrosClientes: [],
  cliente: id, numero: id.toUpperCase(), telefono: null, celular: "300 000 0000", personas: 4,
  lineas: ["Cena navideña para 4 personas", "Pollo"], fechaEntrega: "24 de diciembre", entrega: "Recoge en el restaurante",
  total: 162000, abono: 81000, imagen: null, entregadoAt: null, encuestaAt: null, satisfaccion: null, comentario: null, ...o,
});

describe("excel de auditoría", () => {
  it("convierte la fecha escrita en fecha real", () => {
    const iso = (t: string | null, c = "2026-12-10T15:00:00Z") => fechaDeEntrega(t, new Date(c))?.toISOString().slice(0, 10);
    expect(iso("24 de diciembre")).toBe("2026-12-24");
    expect(iso("sábado 26 de diciembre de 2026")).toBe("2026-12-26");
    expect(iso("6 de enero")).toBe("2027-01-06");
    // Anotado después de entregarlo: sigue siendo este año.
    expect(iso("7 de diciembre")).toBe("2026-12-07");
    expect(iso("31 de febrero")).toBeUndefined();
    expect(iso("el 24")).toBeUndefined();
    expect(iso(null)).toBeUndefined();
  });

  it("señala lo que hay que revisar", () => {
    const r = porRevisar(
      [
        fila("ok"),
        fila("d1", { cliente: "Ana" }),
        fila("d2", { cliente: "ana ", enviado: false }),
        fila("poco", { abono: 50000 }),
        fila("pasada", { fechaEntrega: "7 de diciembre" }),
        fila("pagada", { fechaEntrega: "7 de diciembre", abono: 162000 }),
      ],
      HOY
    );
    expect(r.get("ok")).toBe("");
    expect(r.get("d1")).toBe("Posible duplicado de D2");
    expect(r.get("d2")).toBe("Posible duplicado de D1 · Confirmación sin enviar al cliente");
    expect(r.get("poco")).toBe("Abono menor al 50%");
    expect(r.get("pasada")).toMatch(/Ya se entregó/);
    expect(r.get("pagada")).toBe("");
  });

  it("arma el libro con una fila por factura y valores numéricos", async () => {
    const bytes = await excelExport(
      [fila("b", { cliente: "Beto", fechaEntrega: "31 de diciembre" }), fila("a", { cliente: "=HYPERLINK(1)" })],
      HOY,
      "https://crm.test"
    );
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(bytes as unknown as ArrayBuffer);
    expect(libro.worksheets.map((h) => h.name)).toEqual(["Resumen", "Facturas", "Por cliente", "Satisfacción", "Detalle"]);
    const h = libro.getWorksheet("Facturas")!;
    expect(h.getCell("B5").value).toBe("=HYPERLINK(1)"); // texto, nunca fórmula
    expect(h.getCell("B6").value).toBe("Beto");
    expect(h.getCell("J6").value).toBe(162000);
    expect(h.getCell("C6").value).toEqual(new Date("2026-12-31T00:00:00Z"));
    expect(h.getCell("A6").value).toMatchObject({ text: "B", hyperlink: "https://crm.test/api/pedidos/b/imagen" });
    expect(h.getCell("J3").result).toBe(324000);
  });

  it("lleva la satisfacción de las facturas pagadas al 100 %", async () => {
    const entregadoAt = new Date("2026-12-08T01:00:00Z"); // 7 dic en Bogotá
    const bytes = await excelExport(
      [
        fila("debe"),
        fila("feliz", { abono: 162000, entregadoAt, encuestaAt: entregadoAt, satisfaccion: "excelente", comentario: "=Todo rico" }),
        fila("calla", { abono: 162000, entregadoAt, encuestaAt: entregadoAt, enviado: false }),
      ],
      HOY,
      "https://crm.test"
    );
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(bytes as unknown as ArrayBuffer);
    const s = libro.getWorksheet("Satisfacción")!;
    expect([s.getCell("A5").value, s.getCell("A6").value, s.getCell("A7").value]).toEqual(["CALLA", "FELIZ", null]);
    expect(s.getCell("H5").value).toBe("Sin responder");
    expect(s.getCell("H6").value).toBe("Excelente");
    expect(s.getCell("I6").value).toBe("=Todo rico");
    expect(s.getCell("F6").value).toEqual(new Date("2026-12-07T00:00:00Z"));
    const h = libro.getWorksheet("Facturas")!;
    expect(["X4", "Y4", "Z4"].map((c) => h.getCell(c).value)).toEqual(["Pagada al 100%", "Fecha entregada", "Satisfacción"]);
    expect(h.getCell("X6").result).toBe("No");
    expect(h.getCell("P5").value).toBe(""); // entregada: ya no pide la confirmación
  });

  it("no se rompe sin pedidos", async () => {
    expect((await excelExport([], HOY, "https://crm.test")).length).toBeGreaterThan(1000);
  });
});
