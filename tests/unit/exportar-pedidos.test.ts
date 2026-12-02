import { describe, expect, it } from "vitest";
import { celularesEnTextos, htmlExport, numeroDe, personasDeLineas, ordenarPorCliente, resumen, type FilaExport } from "@/server/exportar-pedidos";

const fila = (cliente: string, o: Partial<FilaExport> = {}): FilaExport => ({
  cliente, numero: "1", telefono: null, celular: null, personas: 4, lineas: ["Pollo"],
  fechaEntrega: "24 de diciembre", entrega: "Recoge", total: 162000, abono: 81000, imagen: null, ...o,
});

describe("exportar pedidos", () => {
  it("ordena por cliente sin importar tildes ni mayúsculas", () => {
    expect(ordenarPorCliente([fila("Óscar"), fila("ana"), fila("Beto")]).map((f) => f.cliente)).toEqual(["ana", "Beto", "Óscar"]);
  });
  it("saca las personas de las líneas del pedido", () => {
    expect(personasDeLineas(["Cena navideña para 4 personas", "Pollo"])).toBe(4);
    expect(personasDeLineas(["Pollo"])).toBeNull();
  });
  it("encuentra celulares escritos de varias formas", () => {
    expect(celularesEnTextos(["Cel: 3005466617", "3186534298/3160239706", "otra vez 300 546 6617", "cc 1014205364"])).toEqual([
      "300 546 6617", "318 653 4298", "316 023 9706",
    ]);
  });
  it("lee personas de texto", () => {
    expect(numeroDe("13 personas")).toBe(13);
    expect(numeroDe(undefined)).toBeNull();
  });
  it("resume cenas, personas, saldo y domicilios", () => {
    const r = resumen([fila("a"), fila("b", { entrega: "Domicilio Cra 7", personas: 10, total: 393000, abono: 196500 })]);
    expect(r).toMatchObject({ cenas: 2, personas: 14, domicilio: 1, recoge: 1, total: 555000, abonos: 277500 });
  });
  it("escapa el HTML", () => {
    expect(htmlExport([fila("<b>x</b>")], new Date())).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

import { pdfExport, textoPdf } from "@/server/exportar-pedidos";
describe("pdf de cenas", () => {
  it("quita emojis pero deja tildes", () => {
    expect(textoPdf("Patry 🩷 Muñoz")).toBe("Patry Muñoz");
  });
  it("genera un PDF válido", async () => {
    const png1x1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const out = await pdfExport(
      [{ cliente: "Ana 🌹", numero: "1", telefono: null, celular: "300 000 0000", personas: 4, lineas: [], fechaEntrega: "24 de diciembre", entrega: "Recoge", total: 1, abono: 1, imagen: png1x1 }],
      new Date()
    );
    expect(Buffer.from(out.slice(0, 5)).toString()).toBe("%PDF-");
  });
});
