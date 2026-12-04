import { withAuth } from "@/lib/api";
import { gastoIa } from "@/server/cerebro/gasto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Gasto de OpenRouter (USD) para la tarjeta de Resultados. */
export const GET = withAuth(async (session) => Response.json(await gastoIa(session.organizationId)));
