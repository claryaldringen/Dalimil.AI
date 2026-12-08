-- The new-chronicle conversation in progress: the municipality settled so far.
CREATE TABLE IF NOT EXISTS chronicle_drafts (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  municipality_id text REFERENCES municipalities(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
