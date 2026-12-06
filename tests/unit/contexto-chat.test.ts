import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ getDb: () => { throw new Error("sin db"); }, schema: {} }));
import { bloqueDeContexto, bloqueDeFecha, conChatCompleto } from "@/server/cerebro/contexto-chat";

describe("contexto del chat", () => {
  it("el bloque incluye el chat y la regla del equipo", () => {
    const b = bloqueDeContexto("[CLIENTE] hola");
    expect(b).toContain("[CLIENTE] hola");
    expect(b).toContain("EQUIPO");
  });
  it("sin conversación igual le dice la fecha de hoy, una sola vez", async () => {
    const crudo = JSON.stringify({ messages: [{ role: "system", content: "x" }, { role: "user", content: "hola" }] });
    const out = await conChatCompleto("org", crudo);
    const msgs = JSON.parse(out).messages;
    expect(msgs[1].role).toBe("system");
    expect(msgs[1].content).toContain("FECHA ACTUAL (Colombia)");
    expect(await conChatCompleto("org", out)).toBe(out);
    expect(await conChatCompleto("org", "no-json")).toBe("no-json");
  });
  it("la fecha va en hora de Bogotá", () => {
    // 5 dic 2026 03:00 UTC = 4 dic 22:00 en Bogotá
    expect(bloqueDeFecha(new Date("2026-12-05T03:00:00Z"))).toContain("hoy es viernes, 4 de diciembre de 2026");
  });
});
