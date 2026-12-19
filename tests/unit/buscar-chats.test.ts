import { describe, expect, it } from "vitest";
import { fragmentoCon, resaltar } from "@/lib/search";
import { patrones } from "@/server/inbox/buscar";

describe("buscar dentro de los chats", () => {
  it("recorta alrededor de lo encontrado", () => {
    const t = `Te confirmo el pedido que hablamos ayer por la tarde a nombre de José Guatibonza, ${"para recoger ".repeat(12)}`;
    const f = fragmentoCon(t, "jose");
    expect(f.startsWith("…")).toBe(true);
    expect(f).toContain("José Guatibonza");
    expect(f.length).toBeLessThan(125);
    expect(fragmentoCon("Jorge", "jorge")).toBe("Jorge");
  });
  it("marca sin importar tildes y solo al inicio de palabra", () => {
    expect(resaltar("Hola José", "jose")).toEqual([
      { texto: "Hola ", coincide: false },
      { texto: "José", coincide: true },
    ]);
    expect(resaltar("mañana", "ana").some((p) => p.coincide)).toBe(false);
  });
  it("lo que escribe el usuario no es una expresión regular", () => {
    expect(patrones("José (a.*)")).toEqual(["\\mjose", "\\(a\\.\\*\\)"]);
  });
});
