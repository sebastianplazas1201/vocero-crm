import { describe, expect, it } from "vitest";
import { sinAudio } from "@/server/brains/deliver";
import { formatoDeAudio, limpiarTranscripcion } from "@/server/cerebro/leer-audio";

const audio = { type: "audio", text: null, waMediaId: "1", assetId: "a" };

describe("notas de voz", () => {
  it("reconoce el formato que manda WhatsApp", () => {
    expect(formatoDeAudio("audio/ogg; codecs=opus")).toBe("ogg");
    expect(formatoDeAudio("audio/mpeg")).toBe("mp3");
    expect(formatoDeAudio("audio/mp4")).toBe("m4a");
    expect(formatoDeAudio(null)).toBe("ogg");
  });
  it("no toma ruido por texto", () => {
    expect(limpiarTranscripcion(" ... ")).toBeNull();
    expect(limpiarTranscripcion(undefined)).toBeNull();
    expect(limpiarTranscripcion("Son  17\nplatos")).toBe("Son 17 platos");
  });
  it("viaja al cerebro como texto, sin el adjunto", () => {
    const m = sinAudio({ ...audio, descripcion: "¿Tienen para el 31?" });
    expect(m).toMatchObject({ type: "text", assetId: null, waMediaId: null });
    expect(m.text).toContain("¿Tienen para el 31?");
    expect(sinAudio({ ...audio, descripcion: null }).text).toContain("Una persona del equipo la escucha");
  });
});
