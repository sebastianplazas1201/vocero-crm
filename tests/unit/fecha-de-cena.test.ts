import { describe, expect, it } from "vitest";
import {
  ALERTA_PAGO_SIN_FECHA,
  daDatosDePago,
  fechaAcordada,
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
