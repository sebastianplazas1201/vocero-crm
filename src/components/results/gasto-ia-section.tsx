"use client";

import { useEffect, useState } from "react";
import { Section } from "./section";

type Gasto =
  | {
      ok: true;
      hoy: number;
      semana: number;
      mes: number;
      total: number;
      limite: number | null;
      restante: number | null;
      creditos: { comprados: number; usados: number; saldo: number } | null;
    }
  | { ok: false; motivo: string };

const usd = (n: number) => `US$ ${n.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Lo que va costando la IA en OpenRouter (Ana, el revisor y el cerebro). */
export function GastoIaSection() {
  const [data, setData] = useState<Gasto | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/ai/gasto")
      .then((r) => r.json() as Promise<Gasto>)
      .then(setData)
      .catch(() => setError("No se pudo consultar el gasto"));
  }, []);

  const tarjetas: [string, number][] =
    data?.ok === true
      ? [
          ["Hoy", data.hoy] as [string, number],
          ["Últimos 7 días", data.semana] as [string, number],
          ["Este mes", data.mes] as [string, number],
          ["Total con esta llave", data.total] as [string, number],
          ...(data.creditos ? [["Saldo disponible", data.creditos.saldo] as [string, number]] : []),
        ]
      : [];

  return (
    <Section
      id="gasto-ia"
      title="Gasto en IA (OpenRouter)"
      hint="Lo que va costando Ana, el revisor y el cerebro. No depende del periodo elegido."
      loading={!data && !error}
      error={error ?? (data && !data.ok ? data.motivo : null)}
      hasData={data?.ok === true}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tarjetas.map(([label, n]) => (
          <div key={label} className="rounded-lg border px-3 py-2">
            <div className="text-[18px] font-bold tabular-nums">{usd(n)}</div>
            <div className="text-xs text-text-3">{label}</div>
          </div>
        ))}
      </div>
      {data?.ok && data.limite !== null && (
        <p className="mt-2 text-xs text-text-3">
          Límite de la llave: {usd(data.limite)} · quedan {usd(data.restante ?? 0)}
        </p>
      )}
    </Section>
  );
}
