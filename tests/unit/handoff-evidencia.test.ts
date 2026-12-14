import { describe, expect, it } from "vitest";
import { clientePideUnaPersona } from "@/server/bot/handoff";

describe("handoff solo con evidencia del cliente", () => {
  it("María Venko: pidió un pedido, no una persona", () => {
    expect(clientePideUnaPersona(["¡Hola Gatos! 🐱 Quiero hacer un pedido."])).toBe(false);
    expect(clientePideUnaPersona(["Es para la cena navideña", "Necesito 10  cenas"])).toBe(false);
    expect(clientePideUnaPersona(["Para el 24 de diciembre", "Tienes domicilio??", "Gracias"])).toBe(false);
  });
  it("preguntar si es una IA no basta: Ana responde con naturalidad", () => {
    expect(clientePideUnaPersona(["¿eres un robot?"])).toBe(false);
  });
  it("sí cuando pide una persona, una llamada o se queja", () => {
    expect(clientePideUnaPersona(["Quiero hablar con una persona"])).toBe(true);
    expect(clientePideUnaPersona(["me pueden llamar?"])).toBe(true);
    expect(clientePideUnaPersona(["Pésimo servicio, quiero poner una queja"])).toBe(true);
    expect(clientePideUnaPersona(["Pásame con un asesor"])).toBe(true);
  });
});
