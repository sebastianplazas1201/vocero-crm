CREATE TABLE "pedido_contacto" (
	"pedido_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "pedido_contacto_pedido_id_contact_id_pk" PRIMARY KEY("pedido_id","contact_id")
);
--> statement-breakpoint
ALTER TABLE "pedido_contacto" ADD CONSTRAINT "pedido_contacto_pedido_id_pedido_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."pedido"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pedido_contacto" ADD CONSTRAINT "pedido_contacto_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pedido_contacto" ADD CONSTRAINT "pedido_contacto_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pedido_contacto_contacto_idx" ON "pedido_contacto" USING btree ("organization_id","contact_id");