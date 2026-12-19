import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { apiRoot } from "@/lib/ai/presets";
import { resolveAiProvider } from "@/lib/ai/provider";
import { getDb, schema } from "@/lib/db";
import { marcarEstadoPorRespuesta } from "@/server/ai/credentials";
import { publish } from "@/server/events/bus";
import { ensureAssetAvailable, leerAdjunto } from "@/server/whatsapp/media";

/**
 * Las notas de voz, en palabras. El cerebro no entiende audio: aquí se
 * transcriben UNA vez (misma llave de Ajustes → IA) y el texto queda en
 * `media_asset.descripcion`. Con eso Ana responde, el equipo lo lee debajo del
 * audio y el buscador de la Bandeja lo encuentra.
 */

/** El primero es el que se usa; los demás, si ese falla o no está disponible. */
const MODELOS = (process.env.AUDIO_MODELS ?? "openai/gpt-4o-transcribe,openai/whisper-large-v3")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);
const TIMEOUT_MS = 25_000;
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_INTENTOS = 2;
const MAX_POR_TURNO = 5;
const DIAS_ATRAS = 30;

const enCurso = new Map<string, Promise<string | null>>();
const intentos = new Map<string, number>();

/** `audio/ogg; codecs=opus` → `ogg`. */
export function formatoDeAudio(mime: string | null): string {
  const tipo = (mime ?? "audio/ogg").split(";")[0]!.trim().toLowerCase().replace(/^audio\//, "");
  return { mpeg: "mp3", mp4: "m4a", "x-m4a": "m4a", "x-wav": "wav", opus: "ogg" }[tipo] ?? tipo;
}

/** Una transcripción sin letras (ruido, silencio, «...») no dice nada. */
export function limpiarTranscripcion(texto: unknown): string | null {
  if (typeof texto !== "string" || !/[\p{L}\p{N}]/u.test(texto)) return null;
  return texto.replace(/\s+/g, " ").trim().slice(0, 4000);
}

/** El texto de la nota de voz, o `null` si no se pudo. Nunca lanza. */
export function transcribirAudio(organizationId: string, assetId: string): Promise<string | null> {
  const ya = enCurso.get(assetId);
  if (ya) return ya;
  const p = transcribir(organizationId, assetId)
    .catch((err) => {
      console.warn(`[audio] ${assetId} no se pudo transcribir:`, err instanceof Error ? err.message : err);
      return null;
    })
    .finally(() => enCurso.delete(assetId));
  enCurso.set(assetId, p);
  return p;
}

async function transcribir(organizationId: string, assetId: string): Promise<string | null> {
  const db = getDb();
  const asset = await ensureAssetAvailable(organizationId, assetId);
  if (!asset || asset.kind !== "audio") return null;
  if (asset.descripcion) return asset.descripcion;
  if ((intentos.get(assetId) ?? 0) >= MAX_INTENTOS) return null;
  const r = await resolveAiProvider(organizationId);
  if (!r.ok) return null;
  const archivo = await leerAdjunto(organizationId, asset);
  if (!archivo || archivo.data.byteLength > MAX_BYTES) return null;
  intentos.set(assetId, (intentos.get(assetId) ?? 0) + 1);

  let ultimo = "sin modelos";
  for (const model of MODELOS) {
    const res = await fetch(`${apiRoot(r.provider.baseUrl)}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${r.provider.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        language: "es",
        input_audio: { data: archivo.data.toString("base64"), format: formatoDeAudio(asset.mimeType) },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((err: unknown) => {
      ultimo = `${model}: ${err instanceof Error ? err.message : "sin respuesta"}`;
      return null;
    });
    if (!res) continue;
    if (!res.ok) {
      const detalle = (await res.text().catch(() => "")).slice(0, 200);
      ultimo = `${model}: ${res.status} ${detalle}`;
      if (r.provider.source === "org" && (res.status === 401 || res.status === 402)) {
        await marcarEstadoPorRespuesta(organizationId, res.status, detalle).catch(() => {});
        break;
      }
      continue;
    }
    const texto = limpiarTranscripcion(((await res.json().catch(() => null)) as { text?: unknown } | null)?.text);
    if (!texto) {
      ultimo = `${model}: sin texto`;
      continue;
    }
    await db
      .update(schema.mediaAsset)
      .set({ descripcion: texto, updatedAt: new Date() })
      .where(and(eq(schema.mediaAsset.id, assetId), eq(schema.mediaAsset.organizationId, organizationId)));
    await avisarTranscripcion(organizationId, assetId, texto).catch(() => {});
    return texto;
  }
  throw new Error(ultimo);
}

/** La bandeja abierta muestra el texto sin recargar. */
async function avisarTranscripcion(organizationId: string, assetId: string, transcripcion: string): Promise<void> {
  const [m] = await getDb()
    .select({ id: schema.message.id, conversationId: schema.message.conversationId, media: schema.mediaAsset })
    .from(schema.message)
    .innerJoin(schema.mediaAsset, eq(schema.mediaAsset.id, schema.message.mediaAssetId))
    .where(and(eq(schema.message.organizationId, organizationId), eq(schema.message.mediaAssetId, assetId)))
    .limit(1);
  if (!m) return;
  publish(organizationId, {
    type: "message.media",
    data: {
      conversationId: m.conversationId,
      messageId: m.id,
      media: {
        assetId,
        kind: m.media.kind,
        mimeType: m.media.mimeType,
        fileName: m.media.fileName,
        fileSize: m.media.fileSize,
        caption: m.media.caption,
        fetchStatus: m.media.fetchStatus,
        payload: m.media.payload,
        transcripcion,
      },
    },
  });
}

/** Transcribe las notas de voz recientes del chat que falten (del cliente y del equipo). Nunca lanza. */
export async function leerAudiosPendientes(organizationId: string, conversationId: string): Promise<void> {
  try {
    const filas = await getDb()
      .select({ id: schema.mediaAsset.id })
      .from(schema.message)
      .innerJoin(schema.mediaAsset, eq(schema.mediaAsset.id, schema.message.mediaAssetId))
      .where(
        and(
          eq(schema.message.organizationId, organizationId),
          eq(schema.message.conversationId, conversationId),
          eq(schema.mediaAsset.kind, "audio"),
          isNull(schema.mediaAsset.descripcion),
          gt(schema.message.createdAt, new Date(Date.now() - DIAS_ATRAS * 86_400_000))
        )
      )
      .orderBy(desc(schema.message.createdAt))
      .limit(MAX_POR_TURNO);
    await Promise.all(filas.map((f) => transcribirAudio(organizationId, f.id)));
  } catch (err) {
    console.warn("[audio] no se leyeron:", err instanceof Error ? err.message : err);
  }
}

/** El historial y los chats que lleva el equipo, para el buscador. */
export async function barrerAudios(tope = 20): Promise<void> {
  const filas = await getDb()
    .select({ id: schema.mediaAsset.id, organizationId: schema.mediaAsset.organizationId })
    .from(schema.mediaAsset)
    .innerJoin(schema.message, eq(schema.message.mediaAssetId, schema.mediaAsset.id))
    .innerJoin(schema.conversation, eq(schema.conversation.id, schema.message.conversationId))
    .where(and(eq(schema.conversation.isTest, false), eq(schema.mediaAsset.kind, "audio"), isNull(schema.mediaAsset.descripcion)))
    .orderBy(desc(schema.mediaAsset.createdAt))
    .limit(500);
  for (const f of filas.filter((x) => (intentos.get(x.id) ?? 0) < MAX_INTENTOS).slice(0, tope)) {
    await transcribirAudio(f.organizationId, f.id);
  }
}
