CREATE TABLE "ai_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text,
	"municipality_id" text,
	"chronicle_entry_id" text,
	"purpose" text NOT NULL,
	"model_id" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cache_read_tokens" integer NOT NULL,
	"cache_write_tokens" integer NOT NULL,
	"web_searches" integer NOT NULL,
	"web_fetches" integer NOT NULL,
	"cost_haler" integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ai_usage_chronicle_entry_idx" ON "ai_usage" USING btree ("chronicle_entry_id");--> statement-breakpoint
CREATE INDEX "ai_usage_created_at_idx" ON "ai_usage" USING btree ("created_at");