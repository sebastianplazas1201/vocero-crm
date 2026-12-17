import { describe, expect, it } from "vitest";
import { conLigados } from "@/server/exportar-pedidos";
import { edicionPedidoSchema, resumenDeCambios } from "@/server/pedidos";

const base = { lineas: ["Cena navideña para 12 personas", "Arroz verde"], total: 471600, abono: 235800, fechaEntrega: "24 de diciembre", entrega: null };

describe("editar un pedido y ligar otro cliente", () => {
  it("la nota dice solo lo que cambió", () => {
    const t = resumenDeCambios(base, { ...base, lineas: ["Cena navideña para 16 personas", "Arroz verde"], total: 628800 });
    expect(t).toBe("Cena navideña para 12 personas → Cena navideña para 16 personas · total $471.600 → $628.800");
    expect(resumenDeCambios(base, { ...base })).toBe("");
  });
  it("cocina ve los dos celulares", () => {
    expect(conLigados("312 588 9701", "573125889701", [{ telefono: "573000000000", nombre: "Carol" }])).toBe("312 588 9701 / +573000000000 (Carol)");
    expect(conLigados(null, "573125889701", [])).toBeNull();
  });
  it("sin `otrosContactos` no se tocan los ligados", () => {
    const r = edicionPedidoSchema.parse({ cliente: "Carlos", lineas: "x", total: 1, abono: 0 });
    expect(r.otrosContactos).toBeUndefined();
  });
});
