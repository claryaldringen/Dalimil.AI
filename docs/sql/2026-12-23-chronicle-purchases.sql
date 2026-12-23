-- Payments for chronicles (via Účtárna). A ledger like ai_usage: the ids carry
-- no foreign keys, so a payment stays on record after its chronicle or user is
-- deleted. Also marks chronicles that predate payments.
BEGIN;

CREATE TABLE IF NOT EXISTS chronicle_purchases (
  id text PRIMARY KEY,
  chronicle_entry_id text NOT NULL,
  user_id text NOT NULL,
  reference text NOT NULL,
  payment_request_id text NOT NULL,
  variable_symbol text NOT NULL,
  amount_haler integer NOT NULL,
  paid_amount_haler integer,
  refunded_amount_haler integer NOT NULL DEFAULT 0,
  allowance_haler integer NOT NULL,
  status text NOT NULL,
  test boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  continued_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS chronicle_purchases_reference_idx
  ON chronicle_purchases (reference);

CREATE INDEX IF NOT EXISTS chronicle_purchases_chronicle_entry_idx
  ON chronicle_purchases (chronicle_entry_id);

ALTER TABLE chronicle_entries
  ADD COLUMN IF NOT EXISTS grandfathered boolean NOT NULL DEFAULT false;

COMMIT;
