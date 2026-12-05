import { and, count, desc, eq, gt } from "drizzle-orm";
import { withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { modeloRevisor, revisorActivo } from "@/server/cerebro/revisor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** El panel del cerebro: sugerencias por aprobar y lo que hizo el revisor esta semana. */
export const GET = withAuth(async (session) => {
  const db = getDb();
  const org = session.organizationId;
  const semana = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [pendientes, aprobados, porVeredicto, recientes] = await Promise.all([
    db
      .select()
      .from(schema.aprendizaje)
      .where(and(eq(schema.aprendizaje.organizationId, org), eq(schema.aprendizaje.estado, "pendiente")))
      .orderBy(desc(schema.aprendizaje.createdAt))
      .limit(100),
    db
      .select({ n: count() })
      .from(schema.aprendizaje)
      .where(and(eq(schema.aprendizaje.organizationId, org), eq(schema.aprendizaje.estado, "aprobado"))),
    db
      .select({ veredicto: schema.revisionRespuesta.veredicto, n: count() })
      .from(schema.revisionRespuesta)
      .where(and(eq(schema.revisionRespuesta.organizationId, org), gt(schema.revisionRespuesta.createdAt, semana)))
      .groupBy(schema.revisionRespuesta.veredicto),
    db
      .select({
        id: schema.revisionRespuesta.id,
        conversationId: schema.revisionRespuesta.conversationId,
        veredicto: schema.revisionRespuesta.veredicto,
        borrador: schema.revisionRespuesta.borrador,
        final: schema.revisionRespuesta.final,
        motivo: schema.revisionRespuesta.motivo,
        createdAt: schema.revisionRespuesta.createdAt,
        cliente: schema.contact.name,
      })
      .from(schema.revisionRespuesta)
      .leftJoin(schema.conversation, eq(schema.conversation.id, schema.revisionRespuesta.conversationId))
      .leftJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
      .where(and(eq(schema.revisionRespuesta.organizationId, org), gt(schema.revisionRespuesta.createdAt, semana)))
      .orderBy(desc(schema.revisionRespuesta.createdAt))
      .limit(40),
  ]);
  return Response.json({
    revisor: { activo: revisorActivo(), modelo: modeloRevisor() ?? "el mismo de Ana" },
    pendientes,
    aprobados: aprobados[0]?.n ?? 0,
    semana: Object.fromEntries(porVeredicto.map((v) => [v.veredicto, v.n])),
    recientes: recientes.filter((r) => r.veredicto === "corregir" || r.veredicto === "esperar"),
  });
});
