import { describe, expect, it } from "vitest";
import { esFallaTecnica } from "@/server/bot/handoff";
import { motivoDeFalla, yaSeAviso, SILENCIO_ENTRE_AVISOS_MS } from "@/server/bot/falla-tecnica";

describe("falla técnica de Ana (llave vencida, 17 dic)", () => {
  it("solo `error` es falla; lo que decide el modelo no", () => {
    expect(esFallaTecnica(" Error ")).toBe(true);
    for (const r of ["modelo", "cliente", undefined, null, ""]) expect(esFallaTecnica(r)).toBe(false);
  });

  it("dice el motivo real", () => {
    expect(motivoDeFalla({ activa: false, motivo: "token_invalido", last4: "1234" } as never)).toContain("venció");
    expect(motivoDeFalla({ activa: false, motivo: "sin_saldo", last4: "1234" } as never)).toContain("saldo");
    expect(motivoDeFalla({ activa: true, origen: "org" } as never)).toContain("falla técnica");
  });

  it("no repite el aviso enseguida, pero sí más tarde o si la alerta era por otra cosa", () => {
    const ahora = new Date();
    const alertaMotivo = motivoDeFalla({ activa: true, origen: "org" } as never);
    expect(yaSeAviso({ alertaAt: ahora, alertaMotivo }, ahora)).toBe(true);
    expect(yaSeAviso({ alertaAt: new Date(ahora.getTime() - SILENCIO_ENTRE_AVISOS_MS - 1), alertaMotivo }, ahora)).toBe(false);
    expect(yaSeAviso({ alertaAt: ahora, alertaMotivo: "Envió comprobante" }, ahora)).toBe(false);
    expect(yaSeAviso({ alertaAt: null, alertaMotivo: null }, ahora)).toBe(false);
  });
});
