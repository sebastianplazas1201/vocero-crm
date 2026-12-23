import { afterEach, describe, expect, it } from "vitest";
import {
  abonoOriginal,
  calificacionDe,
  CALIFICACIONES,
  CUERPO_PLANTILLA_ENCUESTA,
  CUERPO_PLANTILLA_IMAGEN,
  esComentario,
  PIE_ENCUESTA,
  siguienteAbonoInicial,
  textoDeConfirmacionFinal,
  textoDeEncuesta,
} from "@/lib/encuesta";
import { validateBodyVariables } from "@/lib/templates";
import { resumirCierre } from "@/server/cierre-pipeline";
import { esNumeroDePrueba } from "@/server/numero-de-prueba";

describe("encuesta de satisfacción", () => {
  it("arma el mensaje con el primer nombre y el total", () => {
    const t = textoDeEncuesta("Alejandra Hidalgo", 202500);
    expect(t).toMatch(/^\*¡Gracias por elegirnos, Alejandra!\*/);
    expect(t).toContain("$202.500");
    expect(t).not.toContain("{{");
    expect(validateBodyVariables(CUERPO_PLANTILLA_ENCUESTA)).toBeNull();
    expect(validateBodyVariables(CUERPO_PLANTILLA_IMAGEN)).toBeNull();
    expect(PIE_ENCUESTA.length).toBeLessThanOrEqual(60);
    expect(textoDeConfirmacionFinal("ABC123", "Alejandra Hidalgo", 202500)).toMatch(/N\.º ABC123-F[\s\S]*Toca la imagen para verla completa/);
  });
  it("los rótulos caben en un botón de WhatsApp", () => {
    for (const c of CALIFICACIONES) expect(c.rotulo.length).toBeLessThanOrEqual(20);
  });
  it("solo el rótulo exacto califica", () => {
    expect(calificacionDe("Excelente")).toBe("excelente");
    expect(calificacionDe(" por mejorar. ")).toBe("por_mejorar");
    expect(calificacionDe("Excelente, ¿hay cupo para el 31?")).toBeNull();
    expect(calificacionDe("Buenas")).toBeNull();
  });
  it("una cortesía o una pregunta no es un comentario", () => {
    expect(esComentario("La carne llegó fría")).toBe(true);
    for (const t of ["Gracias", "muchas gracias!", "ok", "👍", "¿Tienen para el 31?", "Buenas tardes"]) expect(esComentario(t)).toBe(false);
  });
});

describe("abono de la confirmación original", () => {
  const p = (total: number, abono: number, abonoInicial: number | null = null) => ({ total, abono, abonoInicial });
  it("terminar de pagar guarda el primer abono y la original lo sigue mostrando", () => {
    const inicial = siguienteAbonoInicial(p(81000, 40500), p(81000, 81000));
    expect(inicial).toBe(40500);
    expect(abonoOriginal(p(81000, 81000, inicial))).toBe(40500);
    // Volver a guardar ya pagado no lo pierde.
    expect(siguienteAbonoInicial(p(81000, 81000, 40500), p(81000, 81000))).toBe(40500);
  });
  it("si se corrige y vuelve a deber, se olvida", () => {
    expect(siguienteAbonoInicial(p(81000, 81000, 40500), p(81000, 50000))).toBeNull();
    expect(abonoOriginal(p(81000, 50000, 40500))).toBe(50000);
  });
  it("quien pagó todo de una vez no tiene primer abono", () => {
    expect(siguienteAbonoInicial(p(81000, 0), p(81000, 81000))).toBeNull();
    expect(abonoOriginal(p(81000, 81000))).toBe(81000);
  });
});

describe("cierre en el pipeline", () => {
  const p = { total: 100, abono: 100, entregadoAt: new Date(), encuestaAt: null, satisfaccion: null };
  it("con un pedido sin pagar, el cliente no está al día", () => {
    expect(resumirCierre([p]).pagado).toBe(true);
    expect(resumirCierre([p, { ...p, abono: 50 }]).pagado).toBe(false);
    expect(resumirCierre([p, { ...p, encuestaAt: new Date(), satisfaccion: "buena" }]).satisfaccion).toBe("buena");
  });
});

describe("número de pruebas", () => {
  afterEach(() => {
    delete process.env.NUMEROS_DE_PRUEBA;
  });
  it("reconoce el celular con o sin indicativo; sin configurar, ninguno", () => {
    expect(esNumeroDePrueba("573000000001")).toBe(false);
    process.env.NUMEROS_DE_PRUEBA = "300 000 0001, 3000000002";
    expect(esNumeroDePrueba("573000000001")).toBe(true);
    expect(esNumeroDePrueba("573000000003")).toBe(false);
    expect(esNumeroDePrueba(null)).toBe(false);
  });
});
