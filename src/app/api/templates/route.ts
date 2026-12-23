import { desc } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { isTemplateLanguage } from "@/lib/template-languages";
import { portadaDeEncuesta } from "@/server/encuesta";
import {
  createTemplate,
  serializeTemplate,
  TemplateError,
  templateErrorStatus,
} from "@/server/whatsapp/templates";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  const db = getDb();
  const templates = await db
    .select()
    .from(schema.template)
    .where(scoped(schema.template.organizationId, session.organizationId))
    .orderBy(desc(schema.template.createdAt));
  return Response.json({ templates: templates.map(serializeTemplate) });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
  // Solo los idiomas que Meta acepta: uno fuera de la lista es rechazo seguro.
  language: z
    .string()
    .trim()
    .refine(isTemplateLanguage, "Meta no acepta plantillas en ese idioma"),
  category: z.enum(["UTILITY", "MARKETING"]),
  body: z.string().trim().min(1).max(1024),
  examples: z.array(z.string().trim().max(200)).max(10).optional(),
  botones: z.array(z.string().trim().min(1).max(25)).max(3).optional(),
  pie: z.string().trim().min(1).max(60).optional(),
  /** Con la imagen de la encuesta como encabezado. */
  portada: z.literal("encuesta").optional(),
});

export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  try {
    const { portada, ...datos } = body.data;
    const template = await createTemplate(session.organizationId, {
      ...datos,
      ...(portada ? { imagen: await portadaDeEncuesta(session.organizationId) } : {}),
    });
    return Response.json(
      { template: serializeTemplate(template) },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof TemplateError) {
      return apiError(templateErrorStatus(err), err.code, err.message);
    }
    throw err;
  }
});
