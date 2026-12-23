ALTER TABLE "pedido" ADD COLUMN "entregado_at" timestamp;--> statement-breakpoint
ALTER TABLE "pedido" ADD COLUMN "encuesta_at" timestamp;--> statement-breakpoint
ALTER TABLE "pedido" ADD COLUMN "encuesta_conversation_id" text;--> statement-breakpoint
ALTER TABLE "pedido" ADD COLUMN "encuesta_mensaje_id" text;--> statement-breakpoint
ALTER TABLE "pedido" ADD COLUMN "satisfaccion" text;--> statement-breakpoint
ALTER TABLE "pedido" ADD COLUMN "satisfaccion_at" timestamp;--> statement-breakpoint
ALTER TABLE "pedido" ADD COLUMN "satisfaccion_comentario" text;--> statement-breakpoint
CREATE INDEX "pedido_encuesta_idx" ON "pedido" USING btree ("organization_id","encuesta_conversation_id");