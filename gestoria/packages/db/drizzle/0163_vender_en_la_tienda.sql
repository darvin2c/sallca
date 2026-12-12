ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_channel_check";--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "client_key" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_order_client_key_uidx" ON "sale_order" USING btree ("store_id","client_key") WHERE "sale_order"."client_key" is not null;--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_channel_check" CHECK (channel IN ('whatsapp','instagram','messenger','other','counter'));