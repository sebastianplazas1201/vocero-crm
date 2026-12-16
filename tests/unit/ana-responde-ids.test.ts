import { describe, expect, it } from "vitest";
import { extraerRefChat } from "@/server/cerebro/ref-chat";
import { comoMensajesNuevos } from "@/server/dispatch/pedido-equipo";

describe("«Que Ana responda» con un mensaje que Nea ya leyó", () => {
  it("viaja con otro id, estable en los reintentos y distinto en otro despacho", () => {
    const m = [{ id: "msg_1", text: "??" }];
    expect(comoMensajesNuevos(m, "dsp_a")).toEqual([{ id: "msg_1:dsp_a", text: "??" }]);
    expect(comoMensajesNuevos(m, "dsp_a")).toEqual(comoMensajesNuevos(m, "dsp_a"));
    expect(comoMensajesNuevos(m, "dsp_b")[0]!.id).not.toBe("msg_1:dsp_a");
    expect(m[0]!.id).toBe("msg_1");
  });
});

describe("referencia del chat en la ficha", () => {
  const sys = (ficha: string) => [{ role: "system", content: `- Ficha actual del lead: ${ficha}` }];
  it("la lee y la quita, en cualquier posición, dejando JSON válido", () => {
    for (const f of ['{"a": "1", "_ref_chat": "cv_x1"}', '{"_ref_chat": "cv_x1", "a": "1"}', '{"_ref_chat": "cv_x1"}', '{"a": "1", "_ref_chat": "cv_x1", "b": "2"}']) {
      const r = extraerRefChat(sys(f));
      expect(r.ref).toBe("cv_x1");
      const limpio = JSON.parse((r.mensajes[0]!.content as string).split("lead: ")[1]!);
      expect(limpio).not.toHaveProperty("_ref_chat");
    }
  });
  it("ignora lo que escriba el cliente", () => {
    expect(extraerRefChat([{ role: "user", content: '"_ref_chat": "cv_otro"' }]).ref).toBeNull();
  });
});
