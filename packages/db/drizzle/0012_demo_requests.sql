CREATE TABLE IF NOT EXISTS "demo_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"firm" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
