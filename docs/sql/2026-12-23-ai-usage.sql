-- Every model call the app makes, with its tokens and cost (written by the
-- usage middleware of the provider registry). A ledger, only ever appended
-- to: the ids carry no foreign keys, so a row keeps counting after its user,
-- municipality or chronicle is deleted.
--
-- Deploy order: apply this file and 2026-12-23-chronicle-purchases.sql
-- BEFORE deploying the code that reads them – the Drizzle schema reads
-- chronicle_entries.grandfathered (added by the other file), so without the
-- column every read of a chronicle fails, payments on or off. Then deploy;
-- then run `yarn db:grandfather-chronicles --before <ISO timestamp>`; only
-- then set UCTARNA_URL, UCTARNA_API_KEY and UCTARNA_WEBHOOK_SECRET together.
BEGIN;

CREATE TABLE IF NOT EXISTS ai_usage (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id text,
  municipality_id text,
  chronicle_entry_id text,
  purpose text NOT NULL,
  model_id text NOT NULL,
  input_tokens integer NOT NULL,
  output_tokens integer NOT NULL,
  cache_read_tokens integer NOT NULL,
  cache_write_tokens integer NOT NULL,
  web_searches integer NOT NULL,
  web_fetches integer NOT NULL,
  cost_haler integer NOT NULL
);

CREATE INDEX IF NOT EXISTS ai_usage_chronicle_entry_idx
  ON ai_usage (chronicle_entry_id);

CREATE INDEX IF NOT EXISTS ai_usage_created_at_idx
  ON ai_usage (created_at);

COMMIT;
