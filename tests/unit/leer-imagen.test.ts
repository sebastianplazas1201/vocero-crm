import { describe, expect, it } from "vitest";
import { textoDeMensaje } from "@/server/cerebro/contexto";
import { bloqueDePedidos, numerosDePedido } from "@/server/cerebro/leer-imagen";
import { marcarPedidaPorEquipo, pedidaDesde } from "@/server/dispatch/pedido-equipo";

describe("imágenes del cliente en el contexto de Ana", () => {
  it("muestra lo que se ve y el texto que la acompaña", () => {
    const t = textoDeMensaje({ type: "image", text: null, caption: "Listo, Carlos", descripcion: "Pedido ARAXAO" });
    expect(t).toContain("Pedido ARAXAO");
    expect(t).toContain("Listo, Carlos");
    expect(textoDeMensaje({ type: "image", text: "foto", caption: "foto" })).toBe("[imagen] [texto que acompaña la imagen: foto]");
    expect(textoDeMensaje({ type: "audio", text: null })).toBe("[nota de voz sin transcribir]");
    expect(textoDeMensaje({ type: "audio", text: null, descripcion: "Para el 24" })).toBe("[nota de voz, transcrita: Para el 24]");
    expect(textoDeMensaje({ type: "text", text: "hola" })).toBe("hola");
  });

  it("encuentra el número de pedido y no inventa uno", () => {
    expect(numerosDePedido("Pedido ARAXAO del 5 de dic")).toEqual(["ARAXAO"]);
    expect(numerosDePedido("una foto de un pollo")).toEqual([]);
    expect(bloqueDePedidos([])).toBe("");
  });

  it("da el saldo y deja el cambio en manos del equipo", () => {
    const b = bloqueDePedidos([
      { numero: "ARAXAO", cliente: "Carlos", lineas: ["Arroz verde"], fecha: "24 de diciembre", total: 471600, abono: 235800 },
    ]);
    expect(b).toContain("saldo $235.800");
    expect(b).toContain("lo aprueba el EQUIPO");
  });

  it("sabe cuándo se pulsó el botón, y caduca", () => {
    marcarPedidaPorEquipo("cv_x", 1_000_000);
    expect(pedidaDesde("cv_x", 1_000_500)?.getTime()).toBe(1_000_000);
    expect(pedidaDesde("cv_x", 1_000_000 + 11 * 60_000)).toBeNull();
  });
});
