CREATE TABLE "aprendizaje" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"conversation_id" text,
	"pregunta" text NOT NULL,
	"respuesta" text NOT NULL,
	"evidencia" text,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"kb_entry_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"decidido_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "revision_respuesta" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"conversation_id" text,
	"veredicto" text NOT NULL,
	"borrador" text NOT NULL,
	"final" text,
	"motivo" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "aprendizaje" ADD CONSTRAINT "aprendizaje_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aprendizaje" ADD CONSTRAINT "aprendizaje_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_respuesta" ADD CONSTRAINT "revision_respuesta_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_respuesta" ADD CONSTRAINT "revision_respuesta_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "aprendizaje_org_estado_idx" ON "aprendizaje" USING btree ("organization_id","estado");--> statement-breakpoint
CREATE INDEX "revision_org_fecha_idx" ON "revision_respuesta" USING btree ("organization_id","created_at");