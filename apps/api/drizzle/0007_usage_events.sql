-- One row per AI-spending action, counted to enforce usage limits.
CREATE TABLE "usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX "usage_events_user_idx" ON "usage_events" ("user_id","kind","created_at");
CREATE INDEX "usage_events_kind_idx" ON "usage_events" ("kind","created_at");
-- Server-only: no policies, so the public API keys cannot read or write it.
ALTER TABLE "usage_events" ENABLE ROW LEVEL SECURITY;
