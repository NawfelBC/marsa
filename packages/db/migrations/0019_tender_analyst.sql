DROP INDEX "tender_lanes_row_uq";--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD COLUMN "sheet" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD COLUMN "prices" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD COLUMN "carrier" text;--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD COLUMN "transit_days" integer;--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD COLUMN "rate_valid_to" date;--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD COLUMN "duplicate_of_row" integer;--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "strategy" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "currency" text;--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "error" text;--> statement-breakpoint
CREATE UNIQUE INDEX "tender_lanes_row_uq" ON "tender_lanes" USING btree ("tenant_id","tender_id","sheet","row_index");