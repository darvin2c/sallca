CREATE TABLE "admin"."saas_app" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saas_app_key_check" CHECK ("admin"."saas_app"."key" ~ '^[a-z][a-z0-9-]{1,39}$'),
	CONSTRAINT "saas_app_name_check" CHECK (length(trim("admin"."saas_app"."name")) BETWEEN 1 AND 60)
);
--> statement-breakpoint
ALTER TABLE "admin"."saas_ad" DROP CONSTRAINT "saas_ad_product_check";--> statement-breakpoint
ALTER TABLE "admin"."saas_chat" DROP CONSTRAINT "saas_chat_product_check";--> statement-breakpoint
ALTER TABLE "admin"."saas_client" DROP CONSTRAINT "saas_client_product_check";--> statement-breakpoint
ALTER TABLE "admin"."saas_client" DROP CONSTRAINT "saas_client_organization_id_organization_id_fk";
--> statement-breakpoint
ALTER TABLE "admin"."admin_staff_absence" DROP CONSTRAINT "admin_staff_absence_user_id_admin_staff_user_id_fk";
--> statement-breakpoint
ALTER TABLE "admin"."admin_staff_hours" DROP CONSTRAINT "admin_staff_hours_user_id_admin_staff_user_id_fk";
--> statement-breakpoint
ALTER TABLE "admin"."saas_task" ADD COLUMN "notify_client" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "admin"."saas_seller" ADD COLUMN "meeting_url" text;--> statement-breakpoint
ALTER TABLE "admin"."saas_app" ADD CONSTRAINT "saas_app_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "saas_app_name_uidx" ON "admin"."saas_app" USING btree (lower("name"));--> statement-breakpoint
-- Las apps que ya se venden, antes de las claves foráneas que las piden (ADR 0264).
INSERT INTO "admin"."saas_app" ("key", "name") VALUES
	('dental', 'odentIA'), ('medical', 'latidIA'), ('optical', 'vistIA'), ('gestoria', 'gestorIA');--> statement-breakpoint
ALTER TABLE "admin"."saas_ad" ADD CONSTRAINT "saas_ad_product_saas_app_key_fk" FOREIGN KEY ("product") REFERENCES "admin"."saas_app"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."saas_chat" ADD CONSTRAINT "saas_chat_product_saas_app_key_fk" FOREIGN KEY ("product") REFERENCES "admin"."saas_app"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."saas_client" ADD CONSTRAINT "saas_client_product_saas_app_key_fk" FOREIGN KEY ("product") REFERENCES "admin"."saas_app"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."saas_client" ADD CONSTRAINT "saas_client_organization_id_saas_account_id_fk" FOREIGN KEY ("organization_id") REFERENCES "admin"."saas_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."admin_staff_absence" ADD CONSTRAINT "admin_staff_absence_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."admin_staff_hours" ADD CONSTRAINT "admin_staff_hours_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."saas_chat" ADD CONSTRAINT "saas_chat_product_check" CHECK (("admin"."saas_chat"."product_source" IS NULL OR "admin"."saas_chat"."product_source" IN ('anuncio','enlace','lo_dijo','persona'))
        AND (("admin"."saas_chat"."product" IS NULL) = ("admin"."saas_chat"."product_source" IS NULL)));--> statement-breakpoint
ALTER TABLE "admin"."saas_seller" ADD CONSTRAINT "saas_seller_meeting_url_check" CHECK ("admin"."saas_seller"."meeting_url" IS NULL OR ("admin"."saas_seller"."meeting_url" ~ '^https://[^\s]+$' AND length("admin"."saas_seller"."meeting_url") <= 500));--> statement-breakpoint
-- Las que se agendaron en una conversación ya se le avisan al cliente: siguen igual. A quien ya
-- tiene su cuenta no se le avisaba.
UPDATE "admin"."saas_task" t SET "notify_client" = true
	FROM "admin"."saas_client" c
	WHERE c."id" = t."client_id" AND c."organization_id" IS NULL
		AND t."kind" = 'presentacion' AND t."channel_chat_id" IS NOT NULL;--> statement-breakpoint
-- Cada cuenta de una app que es otro sistema ya es un cliente (como la clínica que abrió su cuenta
-- sola): nace su ficha con lo que la app dijo y su dueño de contacto. Una demo no es cliente. Su
-- venta no se inventa: sin ella, la etapa sale de su cuenta y los reportes de ventas no cambian.
INSERT INTO "admin"."saas_client" ("name", "product", "country_code", "origin", "organization_id", "created_at", "updated_at")
	SELECT left(coalesce(nullif(trim(a."name"), ''), a."external_ref"), 160), a."app",
		CASE WHEN a."country" ~ '^[A-Z]{2}$' THEN a."country" ELSE 'PE' END, 'otro', a."id", a."created_at", now()
	FROM "admin"."saas_account" a
	WHERE a."app" IS NOT NULL
		AND NOT EXISTS (SELECT 1 FROM "admin"."saas_demo" d WHERE d."account_id" = a."id")
		AND NOT EXISTS (SELECT 1 FROM "public"."saas_subscription" s WHERE s."organization_id" = a."id" AND s."is_demo");--> statement-breakpoint
INSERT INTO "admin"."saas_client_contact" ("client_id", "name", "email", "roles", "roles_confirmed", "is_primary", "created_at", "updated_at")
	SELECT c."id", left(coalesce(nullif(trim(u."name"), ''), u."email"), 160), lower(u."email"), '{}', false, true, now(), now()
	FROM "admin"."saas_client" c
	JOIN "admin"."saas_account" a ON a."id" = c."organization_id" AND a."app" IS NOT NULL
	JOIN "auth"."user" u ON u."id" = a."owner_user_id";
