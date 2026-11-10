ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "arr_usd" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "yoy_growth_pct" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "net_burn_usd" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "cash_usd" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "runway_months" integer;
