import { describe, expect, it } from "vitest";
import { esRellenoGenerico, quitarEmojis } from "@/server/filtro-respuesta";

describe("filtro de respuestas de la IA", () => {
  it("detecta el saludo suelto", () => {
    expect(esRellenoGenerico("¿En qué te puedo ayudar, Juan?")).toBe(true);
    expect(esRellenoGenerico("¡Hola! Soy Ana, del equipo de Gatos Restaurante. ¿Cómo puedo ayudarte?")).toBe(true);
    expect(esRellenoGenerico("Hola, Juan. ¿En qué te puedo ayudar?")).toBe(true);
  });
  it("no toca respuestas con contenido", () => {
    expect(esRellenoGenerico("Listo, Juan. El abono del 50% son *101.250* por Llave Bre-B.")).toBe(false);
    expect(esRellenoGenerico("¿Me confirmas el barrio de la dirección?")).toBe(false);
    expect(esRellenoGenerico("Para 4 personas son 162.000. ¿En qué fecha te la llevamos?")).toBe(false);
  });
  it("quita emojis", () => {
    expect(quitarEmojis("¿En qué te puedo ayudar, Juan? 🙂")).toBe("¿En qué te puedo ayudar, Juan?");
    expect(quitarEmojis("Gatos 😺 Restaurante 🎄🎅🏽")).toBe("Gatos Restaurante");
    expect(quitarEmojis("Total: *202.500*\n- Natilla")).toBe("Total: *202.500*\n- Natilla");
  });
});

import { quitarMarcadores, separarNotasInternas } from "@/server/filtro-respuesta";

describe("marcadores sin llenar", () => {
  it("quita [nombre] y {nombre}", () => {
    expect(quitarMarcadores("Gracias, [nombre]. Cuando quieras seguimos.")).toBe("Gracias. Cuando quieras seguimos.");
    expect(quitarMarcadores("Hola {nombre}, ¿cómo vas?")).toBe("Hola, ¿cómo vas?");
  });
});

describe("notas internas que nunca salen al cliente", () => {
  it("quita la aclaración del handoff (caso María Venko)", () => {
    const r = separarNotasInternas(
      "¡Hola! Soy Ana, del equipo de Gatos Restaurante. ¿Tu pedido es para las cenas navideñas o para el restaurante?\n\nAclaración para el equipo: llamé a la herramienta de handoff por error, sin que el cliente lo pidiera. Ya se ejecutará después de este mensaje, así que conviene que alguien revise esta conversación y la retome."
    );
    expect(r.texto).toBe("¡Hola! Soy Ana, del equipo de Gatos Restaurante. ¿Tu pedido es para las cenas navideñas o para el restaurante?");
    expect(r.notas).toHaveLength(1);
    expect(r.notas[0]).toContain("handoff");
  });
  it("salva el saludo si la nota viene en el mismo párrafo", () => {
    const r = separarNotasInternas("Claro, Andrea. Nota interna: usé la herramienta equivocada.");
    expect(r.texto).toBe("Claro, Andrea.");
    expect(r.notas[0]).toContain("Nota interna");
  });
  it("si todo es nota, no queda texto", () => {
    expect(separarNotasInternas("Para el equipo: revisen este chat.").texto).toBe("");
  });
  it("no toca mensajes normales que mencionan al equipo", () => {
    const t = "Recibido, gracias. Lo vamos a confirmar con el equipo y en un momento te escribimos.\n\n¿Me regalas un celular?";
    expect(separarNotasInternas(t)).toEqual({ texto: t, notas: [] });
  });
});
