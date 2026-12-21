CREATE TABLE "appointment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"staff_user_id" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"place" text DEFAULT 'local' NOT NULL,
	"state" text DEFAULT 'scheduled' NOT NULL,
	"attendance" text DEFAULT 'pending' NOT NULL,
	"arrived_at" timestamp with time zone,
	"cancel_reason" text,
	"cancelled_by" text,
	"outside_hours" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appointment_store_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "appointment_state_check" CHECK (state IN ('scheduled','attended','no_show','cancelled')),
	CONSTRAINT "appointment_attendance_check" CHECK (attendance IN ('pending','confirmed')),
	CONSTRAINT "appointment_place_check" CHECK (place IN ('local','home','online')),
	CONSTRAINT "appointment_time_check" CHECK ("appointment"."ends_at" > "appointment"."starts_at" and "appointment"."ends_at" <= "appointment"."starts_at" + interval '12 hours'),
	CONSTRAINT "appointment_cancel_check" CHECK (("appointment"."state" = 'cancelled') = ("appointment"."cancel_reason" is not null) and ("appointment"."cancel_reason" is null or char_length(btrim("appointment"."cancel_reason")) between 3 and 300) and ("appointment"."state" = 'cancelled') = ("appointment"."cancelled_by" is not null) and ("appointment"."cancelled_by" is null or cancelled_by IN ('customer','business','other'))),
	CONSTRAINT "appointment_version_check" CHECK ("appointment"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "schedule_block" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"staff_user_id" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_block_time_check" CHECK ("schedule_block"."ends_at" > "schedule_block"."starts_at" and "schedule_block"."ends_at" <= "schedule_block"."starts_at" + interval '31 days'),
	CONSTRAINT "schedule_block_reason_check" CHECK ("schedule_block"."reason" is null or char_length(btrim("schedule_block"."reason")) between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "service_staff" (
	"store_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "service_staff_pkey" PRIMARY KEY("product_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "order_event" DROP CONSTRAINT "order_event_action_check";--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "kind" text DEFAULT 'product' NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "duration_minutes" smallint;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "places" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "kind" text DEFAULT 'product' NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "sells" text DEFAULT 'products' NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "staff_choice" text DEFAULT 'client' NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "pay_timing" text DEFAULT 'at_store' NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "advance_percent" smallint;--> statement-breakpoint
ALTER TABLE "store_member" ADD COLUMN "attends" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "store_member" ADD COLUMN "work_hours" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_product_fkey" FOREIGN KEY ("store_id","product_id") REFERENCES "public"."product"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_staff_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "public"."account_copy"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_block" ADD CONSTRAINT "schedule_block_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_block" ADD CONSTRAINT "schedule_block_member_fkey" FOREIGN KEY ("store_id","staff_user_id") REFERENCES "public"."store_member"("store_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_staff" ADD CONSTRAINT "service_staff_product_fkey" FOREIGN KEY ("store_id","product_id") REFERENCES "public"."product"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_staff" ADD CONSTRAINT "service_staff_member_fkey" FOREIGN KEY ("store_id","user_id") REFERENCES "public"."store_member"("store_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "appointment_order_uidx" ON "appointment" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "appointment_staff_idx" ON "appointment" USING btree ("store_id","staff_user_id","starts_at");--> statement-breakpoint
CREATE INDEX "appointment_day_idx" ON "appointment" USING btree ("store_id","starts_at");--> statement-breakpoint
CREATE INDEX "schedule_block_day_idx" ON "schedule_block" USING btree ("store_id","starts_at");--> statement-breakpoint
ALTER TABLE "order_event" ADD CONSTRAINT "order_event_action_check" CHECK (action IN ('created','link','proof','payment_confirmed','payment_mismatch','payment_link','shipped','delivered','cancelled','notice','changed','not_delivered','rescheduled','payment_undone','courier','shipping','exchange','money_refunded','preparing','packed','packing_undone','balance_request','return_case','pays_with','back_at_store','payment_reminder','charge_waived','payment_corrected','proof_waiting','invoice','appointment'));--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_kind_check" CHECK (kind IN ('product','service') and (case when "product"."kind" = 'service' then coalesce("product"."duration_minutes" between 5 and 480, false) and cardinality("product"."places") between 1 and 3 and "product"."places" <@ array['local','home','online']::text[] and jsonb_array_length("product"."options") = 0 else "product"."duration_minutes" is null and cardinality("product"."places") = 0 end));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_kind_check" CHECK (kind IN ('product','service'));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_sells_check" CHECK (sells IN ('products','services'));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_services_check" CHECK (staff_choice IN ('client','store') and pay_timing IN ('at_store','advance','upfront') and ("store"."pay_timing" = 'advance') = ("store"."advance_percent" is not null) and ("store"."advance_percent" is null or "store"."advance_percent" between 1 and 99));--> statement-breakpoint
ALTER TABLE "store_member" ADD CONSTRAINT "store_member_hours_check" CHECK (jsonb_typeof("store_member"."work_hours") = 'array' and jsonb_array_length("store_member"."work_hours") <= 14);