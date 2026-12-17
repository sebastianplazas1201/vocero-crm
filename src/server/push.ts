import { eq, inArray } from "drizzle-orm";
import * as webpushNs from "web-push";

// En el bundle de Next el módulo CJS llega sin `default`: se toma el que exista.
const webpush = ((webpushNs as unknown as { default?: typeof webpushNs }).default ?? webpushNs) as typeof webpushNs;
import { getDb, schema } from "@/lib/db";

/**
 * Notificaciones push (Web Push / VAPID): llegan al iPhone (app agregada a la
 * pantalla de inicio, iOS 16.4+) y a Chrome/Android aunque el CRM esté cerrado.
 * Sin VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY no se envía nada.
 */

export function vapidPublica(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

let configurado = false;
function configurar(): boolean {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  if (!configurado) {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:avisos@example.com", pub, priv);
    configurado = true;
  }
  return true;
}

export function textoDelAviso(nombre: string | null, texto: string | null, tipo: string): { titulo: string; cuerpo: string } {
  const titulo = nombre?.trim() || "Nuevo mensaje";
  const etiquetas: Record<string, string> = {
    image: "Foto",
    audio: "Audio",
    video: "Video",
    document: "Documento",
    sticker: "Sticker",
    location: "Ubicación",
  };
  const base = texto?.trim() || etiquetas[tipo] || "Mensaje nuevo";
  const cuerpo = base.length > 140 ? `${base.slice(0, 139)}…` : base;
  return { titulo, cuerpo };
}

/**
 * Solo se avisa cuando hace falta una persona: la IA está en pausa / traspasada,
 * Ana pidió ayuda (ALERTA, PAGO) o el cerebro no pudo contestar.
 */
export function requiereHumano(c: { aiEnabled: boolean; handoffAt: Date | null }, despachoActivo: boolean): boolean {
  return !despachoActivo || !c.aiEnabled || c.handoffAt != null;
}

/** Mensaje entrante en un chat que atiende el equipo. Nunca lanza. */
export async function notificarMensajeNuevo(a: {
  organizationId: string;
  conversationId: string;
  nombre: string | null;
  texto: string | null;
  tipo: string;
}): Promise<void> {
  const { titulo, cuerpo } = textoDelAviso(a.nombre, a.texto, a.tipo);
  await enviarAviso(a.organizationId, a.conversationId, titulo, cuerpo);
}

/** Ana (o el sistema) pide a una persona. Busca el nombre del contacto. Nunca lanza. */
export async function notificarAtencionHumana(organizationId: string, conversationId: string, motivo: string): Promise<void> {
  try {
    const [row] = await getDb()
      .select({ nombre: schema.contact.name })
      .from(schema.conversation)
      .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
      .where(eq(schema.conversation.id, conversationId))
      .limit(1);
    const { titulo, cuerpo } = textoDelAviso(row?.nombre ?? null, motivo, "text");
    await enviarAviso(organizationId, conversationId, `🙋 ${titulo}`, cuerpo);
  } catch (err) {
    console.warn("[push]", err instanceof Error ? err.message : err);
  }
}

/** La IA dejó de funcionar para TODOS los chats: se avisa al pausarse la llave. Nunca lanza. */
export async function notificarIaPausada(organizationId: string, sinSaldo: boolean): Promise<void> {
  await enviarPush(organizationId, {
    titulo: "⚠️ Ana dejó de responder",
    cuerpo: sinSaldo
      ? "La cuenta de IA se quedó sin saldo. Recárgala y prueba la conexión en Ajustes → IA."
      : "La llave de IA venció o no sirve. Pon una nueva en Ajustes → IA.",
    tag: "ia-pausada",
    url: "/settings/ai",
  });
}

async function enviarAviso(organizationId: string, conversationId: string, titulo: string, cuerpo: string): Promise<void> {
  await enviarPush(organizationId, {
    titulo,
    cuerpo,
    tag: conversationId,
    url: `/inbox?conversation=${encodeURIComponent(conversationId)}`,
  });
}

async function enviarPush(
  organizationId: string,
  aviso: { titulo: string; cuerpo: string; tag: string; url: string }
): Promise<void> {
  try {
    if (!configurar()) return;
    const db = getDb();
    const subs = await db
      .select()
      .from(schema.suscripcionPush)
      .where(eq(schema.suscripcionPush.organizationId, organizationId));
    if (!subs.length) return;
    const payload = JSON.stringify(aviso);
    const muertas: string[] = [];
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            payload,
            { TTL: 60 * 60 * 12, urgency: "high" }
          );
        } catch (err) {
          const code = (err as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) muertas.push(s.id);
          else console.warn("[push] no salió:", code ?? (err instanceof Error ? err.message : err));
        }
      })
    );
    if (muertas.length) await db.delete(schema.suscripcionPush).where(inArray(schema.suscripcionPush.id, muertas));
  } catch (err) {
    console.warn("[push]", err instanceof Error ? err.message : err);
  }
}
