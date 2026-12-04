import { apiRoot, presetDeBaseUrl } from "@/lib/ai/presets";
import { resolveAiProvider } from "@/lib/ai/provider";

/**
 * Cuánto se ha gastado en OpenRouter con la llave que tiene el CRM (es la
 * misma con la que piensan Ana, el revisor y el cerebro). OpenRouter lo dice
 * en `GET /v1/key`; los créditos de la cuenta, en `GET /v1/credits`.
 * La llave nunca sale del servidor.
 */
export type GastoIa =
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

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function interpretarKey(data: Record<string, unknown>) {
  return {
    hoy: num(data.usage_daily) ?? 0,
    semana: num(data.usage_weekly) ?? 0,
    mes: num(data.usage_monthly) ?? 0,
    total: num(data.usage) ?? 0,
    limite: num(data.limit),
    restante: num(data.limit_remaining),
  };
}

export async function gastoIa(organizationId: string): Promise<GastoIa> {
  const r = await resolveAiProvider(organizationId);
  if (!r.ok) return { ok: false, motivo: "No hay llave de IA configurada" };
  if (presetDeBaseUrl(r.provider.baseUrl) !== "openrouter") return { ok: false, motivo: "El proveedor no es OpenRouter" };
  const root = apiRoot(r.provider.baseUrl);
  const headers = { Authorization: `Bearer ${r.provider.token}` };
  try {
    const [k, c] = await Promise.all([
      fetch(`${root}/key`, { headers, signal: AbortSignal.timeout(10_000) }),
      fetch(`${root}/credits`, { headers, signal: AbortSignal.timeout(10_000) }).catch(() => null),
    ]);
    if (!k.ok) return { ok: false, motivo: `OpenRouter respondió ${k.status}` };
    const key = ((await k.json()) as { data?: Record<string, unknown> }).data ?? {};
    let creditos: { comprados: number; usados: number; saldo: number } | null = null;
    if (c?.ok) {
      const d = ((await c.json()) as { data?: Record<string, unknown> }).data ?? {};
      const comprados = num(d.total_credits);
      const usados = num(d.total_usage);
      if (comprados !== null && usados !== null) creditos = { comprados, usados, saldo: comprados - usados };
    }
    return { ok: true, ...interpretarKey(key), creditos };
  } catch (err) {
    return { ok: false, motivo: err instanceof Error ? err.message : "Error consultando OpenRouter" };
  }
}
