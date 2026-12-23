/**
 * Teléfonos con los que el equipo prueba (`NUMEROS_DE_PRUEBA`, separados por
 * coma). Sus pedidos funcionan igual, pero no cuentan: ni en el PDF de cocina,
 * ni en el Excel, ni en los montos y la satisfacción del pipeline.
 */
export function esNumeroDePrueba(telefono: string | null | undefined): boolean {
  const t = (telefono ?? "").replace(/\D/g, "");
  if (!t) return false;
  return (process.env.NUMEROS_DE_PRUEBA ?? "")
    .split(",")
    .map((n) => n.replace(/\D/g, ""))
    .some((n) => n.length >= 10 && (t === n || t.endsWith(n)));
}
