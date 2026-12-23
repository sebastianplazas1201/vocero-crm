import type { Cell, Worksheet } from "exceljs";
import type { FilaPedido } from "@/server/exportar-pedidos";
import { CALIFICACIONES, rotuloDe } from "@/lib/encuesta";

/**
 * Los pedidos confirmados en un Excel para auditar: una fila por factura, con
 * columnas para que el equipo marque lo que verificó. Los totales son fórmulas,
 * así que se actualizan al corregir un valor; también llevan el resultado ya
 * calculado para que se vean en el celular sin abrir Excel.
 */

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIA = 86_400_000;

/** Excel no tiene zona horaria: la fecha de Bogotá se guarda como si fuera UTC. */
export function diaBogota(d: Date): Date {
  return new Date(`${d.toLocaleDateString("en-CA", { timeZone: "America/Bogota" })}T00:00:00Z`);
}

/** «24 de diciembre» → fecha. Sin año escrito, es la próxima desde que se hizo el pedido. */
export function fechaDeEntrega(texto: string | null, creado: Date): Date | null {
  const m = texto?.toLowerCase().match(/(\d{1,2})\s+de\s+([a-zé]+)(?:\s+(?:de\s+|del\s+)?(\d{4}))?/);
  if (!m) return null;
  const mes = MESES.indexOf(m[2] === "setiembre" ? "septiembre" : m[2]!);
  if (mes < 0) return null;
  const en = (anio: number) => {
    const f = new Date(Date.UTC(anio, mes, Number(m[1])));
    return f.getUTCMonth() === mes ? f : null;
  };
  if (m[3]) return en(Number(m[3]));
  const base = diaBogota(creado);
  const f = en(base.getUTCFullYear());
  // Un mes de margen: un pedido anotado después de entregarlo no es del año siguiente.
  return f && f.getTime() < base.getTime() - 30 * DIA ? en(base.getUTCFullYear() + 1) : f;
}

const clave = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Lo que alguien debería mirar en cada factura, por id de pedido. */
export function porRevisar(filas: readonly FilaPedido[], hoy: Date): Map<string, string> {
  const dia = diaBogota(hoy).getTime();
  return new Map(
    filas.map((f) => {
      const avisos: string[] = [];
      const gemelas = filas.filter(
        (o) => o.id !== f.id && clave(o.cliente) === clave(f.cliente) && o.fechaEntrega === f.fechaEntrega && o.total === f.total
      );
      if (gemelas.length) avisos.push(`Posible duplicado de ${gemelas.map((g) => g.numero).join(", ")}`);
      if (f.abono > f.total) avisos.push("El abono supera el total");
      else if (f.abono * 2 < f.total) avisos.push("Abono menor al 50%");
      const entrega = fechaDeEntrega(f.fechaEntrega, f.creado);
      if (!entrega) avisos.push("Sin fecha de entrega clara");
      else if (entrega.getTime() < dia && f.abono < f.total) avisos.push("Ya se entregó: confirmar pago del saldo");
      if (!f.personas || f.lineas.some((l) => /por confirmar/i.test(l))) avisos.push("Número de personas por confirmar");
      if (f.satisfaccion === "por_mejorar") avisos.push("Calificó «Por mejorar»");
      // Pagado y entregado: la confirmación del pedido ya no hace falta.
      if (!f.enviado && !f.entregadoAt) avisos.push("Confirmación sin enviar al cliente");
      return [f.id, avisos.join(" · ")];
    })
  );
}

const PESOS = '"$"#,##0;-"$"#,##0;"-"';
const FECHA = "dd/mm/yyyy";
const FUENTE = "Arial";
const OSCURO = "FF1F2937";
const EDITABLE = "FFFFF9DB";

const relleno = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });

function encabezado(hoja: Worksheet, fila: number, titulos: readonly string[], editablesDesde = Infinity, editablesHasta = Infinity) {
  titulos.forEach((t, i) => {
    const c = hoja.getCell(fila, i + 1);
    const editable = i + 1 >= editablesDesde && i + 1 <= editablesHasta;
    c.value = t;
    c.font = { name: FUENTE, size: 10, bold: true, color: { argb: editable ? "FF000000" : "FFFFFFFF" } };
    c.fill = relleno(editable ? "FFFFD966" : OSCURO);
    c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  hoja.getRow(fila).height = 32;
}

function titulo(hoja: Worksheet, texto: string, sub: string) {
  hoja.getCell("A1").value = texto;
  hoja.getCell("A1").font = { name: FUENTE, size: 16, bold: true };
  hoja.getCell("A2").value = sub;
  hoja.getCell("A2").font = { name: FUENTE, size: 10, color: { argb: "FF6B7280" } };
}

function celda(c: Cell, formato?: string, extra: { negrita?: boolean; ajustar?: boolean; centro?: boolean } = {}) {
  c.font = { name: FUENTE, size: 10, bold: extra.negrita };
  c.alignment = { vertical: "top", wrapText: extra.ajustar, horizontal: extra.centro ? "center" : undefined };
  c.border = { bottom: { style: "hair", color: { argb: "FFBFC5CE" } } };
  if (formato) c.numFmt = formato;
}

const pagada = (f: FilaPedido) => f.total > 0 && f.abono >= f.total;
/** En qué va la encuesta de satisfacción de un pedido. */
export const estadoEncuesta = (f: FilaPedido) => rotuloDe(f.satisfaccion) ?? (f.encuestaAt ? "Sin responder" : "Sin enviar");

const suma = <T,>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

/** Filas que necesita un texto ajustado a una columna de ese ancho. */
const renglones = (texto: string, ancho: number) => Math.max(1, Math.ceil((texto.length * 0.95) / ancho));

export async function excelExport(pedidos: readonly FilaPedido[], generado: Date, urlBase: string): Promise<Uint8Array> {
  const { default: ExcelJS } = await import("exceljs");
  const libro = new ExcelJS.Workbook();
  libro.created = generado;
  libro.calcProperties.fullCalcOnLoad = true;

  const filas = pedidos
    .map((p) => ({ ...p, cliente: p.cliente.trim().replace(/\s+/g, " "), dia: fechaDeEntrega(p.fechaEntrega, p.creado) }))
    .sort(
      (a, b) =>
        (a.dia?.getTime() ?? Infinity) - (b.dia?.getTime() ?? Infinity) ||
        a.cliente.localeCompare(b.cliente, "es", { sensitivity: "base" }) ||
        a.creado.getTime() - b.creado.getTime()
    );
  type Fila = (typeof filas)[number];
  const revisar = porRevisar(filas, generado);
  const entregaDe = (f: Fila): Date | string => f.dia ?? (f.fechaEntrega?.trim() || "Sin fecha");
  const modo = (f: Fila) => (!f.entrega ? "Sin dato" : /recog/i.test(f.entrega) ? "Recoge" : "Domicilio");
  const fechaGen = generado.toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "long", timeStyle: "short" });

  const pagina = (filaTitulos: number) => ({
    orientation: "landscape" as const,
    paperSize: 9 as const,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: `${filaTitulos}:${filaTitulos}`,
  });
  const resumen = libro.addWorksheet("Resumen", { views: [{ showGridLines: false }], pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 1 } });
  const hoja = libro.addWorksheet("Facturas", { views: [{ state: "frozen", xSplit: 2, ySplit: 4, showGridLines: false }], pageSetup: pagina(4) });
  const porCliente = libro.addWorksheet("Por cliente", { views: [{ state: "frozen", xSplit: 1, ySplit: 4, showGridLines: false }], pageSetup: pagina(4) });
  const encuestas = libro.addWorksheet("Satisfacción", { views: [{ state: "frozen", xSplit: 2, ySplit: 4, showGridLines: false }], pageSetup: pagina(4) });
  const detalle = libro.addWorksheet("Detalle", { views: [{ state: "frozen", ySplit: 4, showGridLines: false }], pageSetup: pagina(4) });

  // ── Facturas ──────────────────────────────────────────────────────────────
  const INI = 5;
  const FIN = Math.max(INI, INI + filas.length - 1);
  titulo(hoja, "Facturas", `Generado el ${fechaGen}. Las columnas amarillas son para la auditoría: llénalas en este archivo, el CRM no las guarda.`);
  const columnas: [string, number][] = [
    ["Factura", 11], ["Cliente", 30], ["Fecha de entrega", 12], ["Fecha del pedido", 12], ["Celular", 24], ["Otros clientes", 18],
    ["Personas", 10], ["Entrega", 11], ["Dirección", 44], ["Total", 13], ["Valor por persona", 12], ["Abono registrado", 13],
    ["% abonado", 10], ["Saldo", 13], ["Confirmación enviada", 13], ["Por revisar", 34], ["Chat", 10],
    ["Abono verificado", 12], ["Saldo recibido", 13], ["Fecha pago saldo", 13], ["Medio de pago", 14], ["Saldo pendiente", 13], ["Observaciones", 32],
    ["Pagada al 100%", 11], ["Fecha entregada", 12], ["Satisfacción", 14],
  ];
  encabezado(hoja, 4, columnas.map((c) => c[0]), 18, 23);
  columnas.forEach(([, ancho], i) => (hoja.getColumn(i + 1).width = ancho));
  filas.forEach((f, i) => {
    const n = INI + i;
    const otros = f.otrosClientes.join(", ");
    const cel = f.celular || f.telefono || "";
    const avisos = revisar.get(f.id) ?? "";
    const valores = [
      { text: f.numero, hyperlink: `${urlBase}/api/pedidos/${f.id}/imagen`, tooltip: "Ver la factura enviada" },
      f.cliente, entregaDe(f), diaBogota(f.creado), cel, otros, f.personas, modo(f), f.entrega ?? "", f.total,
      { formula: `IF(N(G${n})=0,"",J${n}/G${n})`, result: f.personas ? f.total / f.personas : "" },
      f.abono,
      { formula: `IF(J${n}=0,0,L${n}/J${n})`, result: f.total ? f.abono / f.total : 0 },
      { formula: `J${n}-L${n}`, result: f.total - f.abono },
      f.enviado ? "Sí" : "No", avisos,
      { text: "Abrir", hyperlink: `${urlBase}/inbox?contact=${f.contactId}`, tooltip: "Abrir el chat en el CRM" },
      null, null, null, null,
      { formula: `N${n}-S${n}`, result: f.total - f.abono },
      null,
      { formula: `IF(AND(J${n}>0,L${n}>=J${n}),"Sí","No")`, result: pagada(f) ? "Sí" : "No" },
      f.entregadoAt ? diaBogota(f.entregadoAt) : null,
      estadoEncuesta(f),
    ];
    valores.forEach((v, j) => {
      const c = hoja.getCell(n, j + 1);
      c.value = v;
      const letra = columnas[j]![0];
      celda(c, ["Total", "Valor por persona", "Abono registrado", "Saldo", "Saldo recibido", "Saldo pendiente"].includes(letra) ? PESOS : letra.startsWith("Fecha") ? FECHA : letra === "% abonado" ? "0%" : undefined, {
        ajustar: [2, 5, 6, 9, 16, 23].includes(j + 1),
        centro: [3, 4, 7, 8, 13, 15, 17, 18, 20, 24, 25, 26].includes(j + 1),
      });
      if (j === 0 || j === 16) c.font = { name: FUENTE, size: 10, underline: true, color: { argb: "FF1D4ED8" } };
      if (j >= 17 && j <= 22 && j !== 21) c.fill = relleno(EDITABLE);
    });
    if (avisos) hoja.getCell(n, 16).fill = relleno("FFFDE2E1");
    hoja.getCell(n, 18).dataValidation = { type: "list", allowBlank: true, formulae: ['"Sí,No"'] };
    hoja.getCell(n, 21).dataValidation = { type: "list", allowBlank: true, formulae: ['"Bre-B,Transferencia,Efectivo,Tarjeta,Otro"'] };
    hoja.getRow(n).height = 14 * Math.max(renglones(f.cliente, 30), renglones(cel, 24), renglones(otros, 18), renglones(f.entrega ?? "", 44), renglones(avisos, 34)) + 3;
  });
  // Arriba y con SUBTOTAL: al filtrar, suman solo lo que se ve.
  const totales: [string, number][] = [
    ["G", suma(filas, (f) => f.personas ?? 0)], ["J", suma(filas, (f) => f.total)], ["L", suma(filas, (f) => f.abono)],
    ["N", suma(filas, (f) => f.total - f.abono)], ["S", 0], ["V", suma(filas, (f) => f.total - f.abono)],
  ];
  for (let j = 1; j <= columnas.length; j++) {
    celda(hoja.getCell(3, j), undefined, { negrita: true });
    hoja.getCell(3, j).fill = relleno("FFE5E7EB");
  }
  hoja.getCell("A3").value = "Total";
  hoja.getCell("B3").value = "(de las filas visibles al filtrar)";
  for (const [l, result] of totales) {
    const c = hoja.getCell(`${l}3`);
    c.value = { formula: `SUBTOTAL(109,${l}${INI}:${l}${FIN})`, result };
    c.numFmt = l === "G" ? "#,##0" : PESOS;
    if (l === "G") c.alignment = { horizontal: "center", vertical: "top" };
  }
  hoja.autoFilter = { from: { row: 4, column: 1 }, to: { row: FIN, column: columnas.length } };

  const col = (l: string) => `Facturas!$${l}$${INI}:$${l}$${FIN}`;

  // ── Por cliente ───────────────────────────────────────────────────────────
  titulo(porCliente, "Por cliente", "Una fila por cliente, en orden alfabético. Los valores salen de la hoja Facturas.");
  const grupos = new Map<string, Fila[]>();
  for (const f of filas) grupos.set(clave(f.cliente), [...(grupos.get(clave(f.cliente)) ?? []), f]);
  const clientes = [...grupos.values()].sort((a, b) => a[0]!.cliente.localeCompare(b[0]!.cliente, "es", { sensitivity: "base" }));
  encabezado(porCliente, 4, ["Cliente", "Celular", "Facturas", "N.º de facturas", "Fechas de entrega", "Personas", "Total", "Abono registrado", "Saldo", "Saldo recibido", "Saldo pendiente"]);
  [32, 24, 10, 20, 22, 10, 14, 14, 14, 14, 14].forEach((w, i) => (porCliente.getColumn(i + 1).width = w));
  const fechaTexto = (f: Fila) => f.dia?.toLocaleDateString("es-CO", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }) ?? f.fechaEntrega ?? "Sin fecha";
  clientes.forEach((g, i) => {
    const n = INI + i;
    const cel = [...new Set(g.map((f) => f.celular || f.telefono).filter(Boolean))].join(" / ");
    const saldo = suma(g, (f) => f.total - f.abono);
    const s = (l: string, result: number) => ({ formula: `SUMIFS(${col(l)},${col("B")},$A${n})`, result });
    const valores = [
      g[0]!.cliente, cel, { formula: `COUNTIFS(${col("B")},$A${n})`, result: g.length },
      g.map((f) => f.numero).join(", "), [...new Set(g.map(fechaTexto))].join(", "),
      s("G", suma(g, (f) => f.personas ?? 0)), s("J", suma(g, (f) => f.total)), s("L", suma(g, (f) => f.abono)), s("N", saldo), s("S", 0), s("V", saldo),
    ];
    valores.forEach((v, j) => {
      const c = porCliente.getCell(n, j + 1);
      c.value = v;
      celda(c, j >= 6 ? PESOS : undefined, { ajustar: j < 5 && j !== 2, centro: j === 2 || j === 5 });
    });
    porCliente.getRow(n).height = 14 * Math.max(renglones(g[0]!.cliente, 32), renglones(cel, 24), renglones(String(valores[3]), 20), renglones(String(valores[4]), 22)) + 3;
  });
  const finClientes = Math.max(INI, INI + clientes.length - 1);
  for (let j = 1; j <= 11; j++) {
    celda(porCliente.getCell(3, j), j >= 7 ? PESOS : undefined, { negrita: true, centro: j === 3 || j === 6 });
    porCliente.getCell(3, j).fill = relleno("FFE5E7EB");
  }
  porCliente.getCell("A3").value = "Total";
  const deFacturas: Record<string, number> = { C: filas.length, F: totales[0]![1], G: totales[1]![1], H: totales[2]![1], I: totales[3]![1], J: 0, K: totales[5]![1] };
  for (const [l, result] of Object.entries(deFacturas)) {
    porCliente.getCell(`${l}3`).value = { formula: `SUBTOTAL(109,${l}${INI}:${l}${finClientes})`, result };
  }
  porCliente.autoFilter = { from: { row: 4, column: 1 }, to: { row: finClientes, column: 11 } };

  // ── Satisfacción ──────────────────────────────────────────────────────────
  titulo(encuestas, "Satisfacción", "Las facturas pagadas al 100%. La encuesta se envía desde el CRM al marcar la cena como entregada.");
  const cerradas = filas.filter(pagada);
  encabezado(encuestas, 4, ["Factura", "Cliente", "Celular", "Fecha de entrega", "Total", "Fecha entregada", "Encuesta enviada", "Satisfacción", "Comentario"]);
  [11, 32, 24, 13, 14, 13, 13, 15, 60].forEach((w, i) => (encuestas.getColumn(i + 1).width = w));
  const COLOR: Record<string, string> = { excelente: "FFD1FAE5", buena: "FFFEF3C7", por_mejorar: "FFFDE2E1" };
  cerradas.forEach((f, i) => {
    const n = INI + i;
    const cel = f.celular || f.telefono || "";
    [
      f.numero, f.cliente, cel, entregaDe(f), f.total, f.entregadoAt ? diaBogota(f.entregadoAt) : "Sin marcar",
      f.encuestaAt ? diaBogota(f.encuestaAt) : "Sin enviar", estadoEncuesta(f), f.comentario ?? "",
    ].forEach((v, j) => {
      const c = encuestas.getCell(n, j + 1);
      c.value = v;
      celda(c, j === 4 ? PESOS : [3, 5, 6].includes(j) ? FECHA : undefined, { ajustar: [1, 2, 8].includes(j), centro: [3, 5, 6, 7].includes(j) });
    });
    if (f.satisfaccion) encuestas.getCell(n, 8).fill = relleno(COLOR[f.satisfaccion]!);
    encuestas.getRow(n).height = 14 * Math.max(renglones(f.cliente, 32), renglones(cel, 24), renglones(f.comentario ?? "", 60)) + 3;
  });
  encuestas.autoFilter = { from: { row: 4, column: 1 }, to: { row: Math.max(INI, INI + cerradas.length - 1), column: 9 } };

  // ── Detalle ───────────────────────────────────────────────────────────────
  titulo(detalle, "Detalle de cada factura", "Una fila por cada línea de la factura. Filtra por factura, cliente o plato.");
  encabezado(detalle, 4, ["Factura", "Cliente", "Fecha de entrega", "Línea", "Descripción"]);
  [11, 34, 14, 8, 78].forEach((w, i) => (detalle.getColumn(i + 1).width = w));
  let d = INI;
  for (const f of filas) {
    f.lineas.forEach((l, i) => {
      [f.numero, f.cliente, entregaDe(f), i + 1, l].forEach((v, j) => {
        const c = detalle.getCell(d, j + 1);
        c.value = v;
        celda(c, j === 2 ? FECHA : undefined, { centro: j === 2 || j === 3, ajustar: j === 4, negrita: i === 0 });
      });
      detalle.getRow(d).height = 14 * renglones(l, 78) + 3;
      d++;
    });
  }
  detalle.autoFilter = { from: { row: 4, column: 1 }, to: { row: Math.max(INI, d - 1), column: 5 } };

  // ── Resumen ───────────────────────────────────────────────────────────────
  titulo(resumen, "Auditoría de pedidos confirmados", `Generado el ${fechaGen}`);
  [30, 16, 12, 16, 16, 16, 16, 16, 12, 12].forEach((w, i) => (resumen.getColumn(i + 1).width = w));
  const conAviso = filas.filter((f) => revisar.get(f.id));
  const cifras: [string, string, number, string][] = [
    ["Facturas", `COUNTA(${col("A")})`, filas.length, "#,##0"],
    ["Clientes", `COUNTA('Por cliente'!$A$${INI}:$A$${finClientes})`, clientes.length, "#,##0"],
    ["Personas (platos)", `SUM(${col("G")})`, totales[0]![1], "#,##0"],
    ["Total facturado", `SUM(${col("J")})`, totales[1]![1], PESOS],
    ["Abonos registrados", `SUM(${col("L")})`, totales[2]![1], PESOS],
    ["Saldo", `SUM(${col("N")})`, totales[3]![1], PESOS],
    ["Saldo recibido (auditoría)", `SUM(${col("S")})`, 0, PESOS],
    ["Saldo pendiente", `SUM(${col("V")})`, totales[5]![1], PESOS],
    ["Abonos verificados", `COUNTIFS(${col("R")},"Sí")`, 0, "0"],
    ["Facturas por revisar", `COUNTIFS(${col("P")},"?*")`, conAviso.length, "0"],
    ["Pagadas al 100%", `COUNTIFS(${col("X")},"Sí")`, filas.filter(pagada).length, "0"],
  ];
  cifras.forEach(([t, formula, result, fmt], i) => {
    const n = 4 + i;
    resumen.getCell(n, 1).value = t;
    celda(resumen.getCell(n, 1));
    resumen.getCell(n, 2).value = { formula, result };
    celda(resumen.getCell(n, 2), fmt, { negrita: true });
  });

  let n = 4 + cifras.length + 1;
  const seccion = (t: string) => {
    resumen.getCell(n, 1).value = t;
    resumen.getCell(n, 1).font = { name: FUENTE, size: 12, bold: true };
    n++;
  };
  seccion("Por fecha de entrega");
  encabezado(resumen, n, ["Fecha de entrega", "Facturas", "Personas", "Total", "Abono registrado", "Saldo", "Saldo recibido", "Saldo pendiente", "Domicilio", "Recoge"]);
  n++;
  const dias = new Map<string, Fila[]>();
  for (const f of filas) dias.set(fechaTexto(f), [...(dias.get(fechaTexto(f)) ?? []), f]);
  const iniDias = n;
  for (const g of dias.values()) {
    const fila = n;
    const s = (l: string, result: number) => ({ formula: `SUMIFS(${col(l)},${col("C")},$A${fila})`, result });
    const cuenta = (m: string) => ({ formula: `COUNTIFS(${col("C")},$A${fila},${col("H")},"${m}")`, result: g.filter((f) => modo(f) === m).length });
    const saldo = suma(g, (f) => f.total - f.abono);
    [
      entregaDe(g[0]!), { formula: `COUNTIFS(${col("C")},$A${fila})`, result: g.length }, s("G", suma(g, (f) => f.personas ?? 0)),
      s("J", suma(g, (f) => f.total)), s("L", suma(g, (f) => f.abono)), s("N", saldo), s("S", 0), s("V", saldo), cuenta("Domicilio"), cuenta("Recoge"),
    ].forEach((v, j) => {
      const c = resumen.getCell(fila, j + 1);
      c.value = v;
      celda(c, j === 0 ? FECHA : j >= 3 && j <= 7 ? PESOS : "0");
      if (j === 0) c.alignment = { horizontal: "left", vertical: "top" };
    });
    n++;
  }
  if (filas.length) {
    const saldo = totales[3]![1];
    const resultados = [filas.length, totales[0]![1], totales[1]![1], totales[2]![1], saldo, 0, saldo, filas.filter((f) => modo(f) === "Domicilio").length, filas.filter((f) => modo(f) === "Recoge").length];
    resumen.getCell(n, 1).value = "Total";
    celda(resumen.getCell(n, 1), undefined, { negrita: true });
    resultados.forEach((result, j) => {
      const l = "BCDEFGHIJ"[j]!;
      const c = resumen.getCell(`${l}${n}`);
      c.value = { formula: `SUM(${l}${iniDias}:${l}${n - 1})`, result };
      celda(c, j >= 2 && j <= 6 ? PESOS : "0", { negrita: true });
    });
    for (let j = 1; j <= 10; j++) resumen.getCell(n, j).fill = relleno("FFE5E7EB");
    n++;
  }

  n++;
  seccion("Satisfacción de los clientes");
  for (const rotulo of [...CALIFICACIONES.map((c) => c.rotulo), "Sin responder"]) {
    resumen.getCell(n, 1).value = rotulo;
    celda(resumen.getCell(n, 1));
    resumen.getCell(n, 2).value = { formula: `COUNTIFS(${col("Z")},A${n})`, result: filas.filter((f) => estadoEncuesta(f) === rotulo).length };
    celda(resumen.getCell(n, 2), "0", { negrita: true });
    n++;
  }

  if (conAviso.length) {
    n++;
    seccion("Facturas por revisar");
    encabezado(resumen, n, ["Cliente", "Factura", "Entrega", "Total", "Qué revisar"]);
    resumen.mergeCells(n, 5, n, 10);
    n++;
    for (const f of conAviso) {
      const fila = n;
      [f.cliente, f.numero, entregaDe(f), f.total, revisar.get(f.id)!].forEach((v, j) => {
        resumen.getCell(fila, j + 1).value = v;
        celda(resumen.getCell(fila, j + 1), j === 2 ? FECHA : j === 3 ? PESOS : undefined, { ajustar: j === 0 });
        if (j === 4) resumen.getCell(fila, 5).alignment = { vertical: "top", indent: 1 };
      });
      resumen.mergeCells(fila, 5, fila, 10);
      resumen.getRow(fila).height = 14 * renglones(f.cliente, 30) + 3;
      n++;
    }
  }

  n++;
  seccion("Cómo usar este archivo");
  for (const t of [
    "Facturas: una fila por factura. El número abre la imagen de la factura y «Abrir» lleva al chat, con tu sesión del CRM iniciada.",
    "Llena solo las columnas amarillas. Ejemplo: Abono verificado «Sí», Saldo recibido 81000, Fecha pago saldo 24/12/2026, Medio de pago «Efectivo».",
    "«Abono registrado» es lo que el equipo anotó en el CRM; compáralo con el extracto del banco antes de marcarlo como verificado.",
    "Cada descarga es una foto nueva del CRM y no trae lo que hayas llenado en un archivo anterior.",
  ]) {
    resumen.getCell(n, 1).value = t;
    resumen.getCell(n, 1).font = { name: FUENTE, size: 10 };
    n++;
  }

  return new Uint8Array(await libro.xlsx.writeBuffer());
}
