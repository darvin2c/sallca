ALTER TABLE "store" DROP CONSTRAINT "store_demo_kind_check";--> statement-breakpoint
ALTER TABLE "store_demo_build" DROP CONSTRAINT "store_demo_build_kind_check";--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_demo_kind_check" CHECK (demo_kind IN ('footwear','clothing','beauty','salon'));--> statement-breakpoint
ALTER TABLE "store_demo_build" ADD CONSTRAINT "store_demo_build_kind_check" CHECK (kind IN ('footwear','clothing','beauty','salon'));