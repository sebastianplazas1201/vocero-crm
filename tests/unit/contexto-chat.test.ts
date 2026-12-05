import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ getDb: () => { throw new Error("sin db"); }, schema: {} }));
import { bloqueDeContexto, conChatCompleto } from "@/server/cerebro/contexto-chat";

describe("contexto del chat", () => {
  it("el bloque incluye el chat y la regla del equipo", () => {
    const b = bloqueDeContexto("[CLIENTE] hola");
    expect(b).toContain("[CLIENTE] hola");
    expect(b).toContain("EQUIPO");
  });
  it("si algo falla devuelve la petición intacta", async () => {
    const crudo = JSON.stringify({ messages: [{ role: "user", content: "hola" }] });
    expect(await conChatCompleto("org", crudo)).toBe(crudo);
    expect(await conChatCompleto("org", "no-json")).toBe("no-json");
  });
});
