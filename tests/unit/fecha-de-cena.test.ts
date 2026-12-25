import { describe, expect, it, vi } from "vitest";
import {
  ALERTA_PAGO_CENAS_CERRADAS,
  ALERTA_PAGO_SIN_FECHA,
  CENAS_CERRADAS_TEXTO,
  cenasCerradas,
  daDatosDePago,
  esRecursoDeCenas,
  fechaAcordada,
  revisarCierre,
  revisarFecha,
  type LineaFecha,
} from "@/lib/fecha-de-cena";

const c = (texto: string): LineaFecha => ({ quien: "CLIENTE", texto });
const a = (texto: string): LineaFecha => ({ quien: "ANA", texto });
const inicio = c("Me interesa la cena navideña");
const LLAVE =
  "Gracias, Nelson. Con la dirección confirmada, el abono del 50% es de 101.250, por Llave Bre-B a la llave @PLA283 (a nombre de Juan Plazas). El saldo de 101.250 se paga al recibir la cena.\n\nCuando hagas el pago, envíame el comprobante por aquí.";

describe("fecha acordada", () => {
  it.each([
    [[c("Para el 31")], true],
    [[c("31")], true],
    [[c("31 de diciembre")], true],
    [[c("[nota de voz, transcrita: la quiero para el 31 de diciembre]")], true],
    [[a("Solo nos queda cupo para el 31 de diciembre. ¿Te sirve?"), c("Sí")], true],
    [[a("Solo queda el 31 de diciembre; se pide hasta el 26. ¿Te sirve?"), c("dale")], true],
    [[c("para el 24"), a("Solo queda el 31 de diciembre"), c("listo, me sirve")], true],
    // No es un acuerdo
    [[c("5"), c("A domicilio")], false],
    [[a("Solo nos queda cupo para el 31 de diciembre. ¿Te sirve?")], false],
    [[a("Solo nos queda el 31 de diciembre. ¿Te sirve?"), c("No, tiene que ser el 24")], false],
    [[a("Solo nos queda el 31 de diciembre. ¿Te sirve?"), c("No")], false],
    [[a("Hay cupo del 26 al 31 de diciembre"), c("ok")], false],
    [[c("Para el 31"), c("mejor para el 24")], false],
    [[c("Para el 24")], false],
    [[c("¿tienen para el 24 o el 31?")], false],
    // Un 31 que no es la fecha
    [[c("Calle 31 # 5-98"), c("apto 31 torre 2"), c("Carrera 101 # 82 52")], false],
    [[c("[imagen. Lo que se ve: comprobante del 31 de diciembre]")], false],
  ] as [LineaFecha[], boolean][])("%j → %s", (lineas, esperado) => {
    expect(fechaAcordada(lineas)).toBe(esperado);
  });
});

describe("revisión del mensaje de Ana", () => {
  it("el caso de neldamo: sin fecha, la llave no sale y se pregunta", () => {
    const r = revisarFecha(LLAVE, false, [inicio, c("5"), c("A domicilio"), c("Si está bien así")]);
    expect(r.retenido).toBe(true);
    expect(daDatosDePago(r.texto)).toBe(false);
    expect(r.texto).not.toMatch(/abono del|comprobante|saldo/);
    expect(r.texto).toContain("31 de diciembre");
    expect(r.texto).toMatch(/^Gracias, Nelson\./);
  });
  it("conserva el precio si solo preguntó cuánto vale", () => {
    const r = revisarFecha(
      "Para 20 personas, el total es 786.000 (a 39.300 por persona). Para separar la fecha se paga un abono del 50%, que son 393.000, por Llave Bre-B a @PLA283. El saldo se paga al recibir.\n\nPara armar el pedido, ¿qué proteína prefieres?",
      false,
      [c("precio de la comida navideña"), c("20 personas")]
    );
    expect(r.texto).toContain("786.000 (a 39.300 por persona).");
    expect(daDatosDePago(r.texto)).toBe(false);
    expect(r.texto.match(/\?/g)).toHaveLength(1);
  });
  it("con la fecha acordada sale completo y nombra la fecha", () => {
    const r = revisarFecha(LLAVE, false, [inicio, c("para el 31")]);
    expect(r.retenido).toBe(false);
    expect(r.texto).toBe(`Tu cena queda para el *31 de diciembre*.\n\n${LLAVE}`);
    const ya = `Para el 31 de diciembre, el abono es 81.000 a la llave @PLA283.`;
    expect(revisarFecha(ya, false, [inicio, c("para el 31")]).texto).toBe(ya);
  });
  it("comprobante sin fecha: pregunta y avisa al equipo", () => {
    const r = revisarFecha("Recibido, gracias.", true, [inicio, c("Ya pagué")]);
    expect(r.alerta).toBe(ALERTA_PAGO_SIN_FECHA);
    expect(r.texto).toContain("¿Tu cena es para esa fecha?");
    expect(revisarFecha("Recibido, gracias.", true, [inicio, c("para el 31"), c("Ya pagué")]).alerta).toBeNull();
  });
  it("«ya vi el comprobante» cuenta como pago aunque falte la marca", () => {
    const r = revisarFecha("Gracias, Nelson. Ya vi el comprobante: $101.250 a la llave @PLA283.", false, [inicio, c("He realizado el pago")]);
    expect(r).toMatchObject({ retenido: false, alerta: ALERTA_PAGO_SIN_FECHA });
    expect(r.texto).toContain("Ya vi el comprobante");
  });
  it("no repite una fecha sin cupo", () => {
    const r = revisarFecha("Gracias, Caris. Quedó anotado para el 24 de diciembre. El abono es 121.500 a @PLA283.", false, [inicio, c("Para el 24")]);
    expect(r.texto).toMatch(/^Gracias, Caris\.\n\nAntes del abono/);
  });
  it("no toca lo que no es de cenas ni lo que no habla de pago", () => {
    const d = "Puedes pagar a la llave @PLA283.";
    expect(revisarFecha(d, false, [c("un domicilio de almuerzo")]).texto).toBe(d);
    expect(revisarFecha("¿Qué salsa prefieres?", false, [inicio]).texto).toBe("¿Qué salsa prefieres?");
  });
});

describe("cenas cerradas", () => {
  const nada = { pago: false, pideCena: false };
  it("cerradas salvo que el entorno diga lo contrario", () => {
    expect(cenasCerradas()).toBe(true);
    vi.stubEnv("CENAS_NAVIDENAS", "abiertas");
    expect(cenasCerradas()).toBe(false);
    vi.unstubAllEnvs();
  });
  it.each([
    "Sí, todavía tenemos cenas. En este momento solo nos queda cupo para el *31 de diciembre*. ¿Te sirve esa fecha?",
    "Perfecto, Carlos, el 31 de diciembre sí tenemos cupo.",
    "Con gusto. ¿Qué proteína prefieres?",
  ])("no ofrece: %s", (t) => {
    expect(revisarCierre(t, nada, [inicio], false)).toMatchObject({ texto: CENAS_CERRADAS_TEXTO, retenido: true });
  });
  it("el menú y las listas de cenas no salen, ni a quien ya tiene pedido", () => {
    for (const n of ["menu-cenas", "proteinas", "acompanamiento-1", "salsa", "Elige tu salsa"]) expect(esRecursoDeCenas(n)).toBe(true);
    expect(esRecursoDeCenas("carta")).toBe(false);
    expect(revisarCierre("Aquí te dejo el menú.", { pago: false, pideCena: true }, [], true).texto).toBe(CENAS_CERRADAS_TEXTO);
  });
  it("la llave no sale para una cena nueva, sí para el saldo de una confirmada", () => {
    const r = revisarCierre(LLAVE, nada, [inicio, c("para el 31")], false);
    expect(r.retenido).toBe(true);
    expect(daDatosDePago(r.texto)).toBe(false);
    expect(r.texto).not.toMatch(/101\.250|abono/);
    const saldo = "El saldo de 81.000 lo pagas a la llave @PLA283.";
    expect(revisarCierre(saldo, nada, [inicio], true)).toEqual({ texto: saldo, alerta: null, retenido: false });
  });
  it("un pago sin pedido avisa al equipo y no cambia el mensaje", () => {
    const r = revisarCierre("Recibido, gracias.", { pago: true, pideCena: false }, [inicio], false);
    expect(r).toEqual({ texto: "Recibido, gracias.", alerta: ALERTA_PAGO_CENAS_CERRADAS, retenido: false });
  });
  it("no toca una negativa ni lo que no es de cenas", () => {
    for (const t of [
      "Las cenas ya están cerradas y no tenemos cupo para el 31 de diciembre.",
      "Tu cena del 31 de diciembre se entrega de 9:00 a. m. a 2:00 p. m.",
      "Las cenas ya cerraron, pero tenemos disponibilidad para una mesa el 28.",
      CENAS_CERRADAS_TEXTO,
    ])
      expect(revisarCierre(t, nada, [inicio], false).texto).toBe(t);
    // Preguntó por la cena y terminó pidiendo un almuerzo.
    const pago = "El total es 72.000, a la llave @PLA283.";
    expect(revisarCierre(pago, nada, [inicio, a(CENAS_CERRADAS_TEXTO), c("entonces un almuerzo a domicilio")], false).texto).toBe(pago);
    const almuerzo = "Puedes pagar el almuerzo a la llave @PLA283.";
    expect(revisarCierre(almuerzo, nada, [c("un domicilio de almuerzo")], false).texto).toBe(almuerzo);
  });
});
