-- Memberships replace users.municipality_id (one account, several municipalities).
-- Step 1 of 2: create the table and copy today's links. The column is dropped
-- in 2026-12-08-drop-user-municipality.sql once no code reads it.
BEGIN;

CREATE TABLE IF NOT EXISTS municipality_members (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  municipality_id text NOT NULL REFERENCES municipalities(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, municipality_id)
);

CREATE INDEX IF NOT EXISTS municipality_members_municipality_idx
  ON municipality_members (municipality_id);

INSERT INTO municipality_members (user_id, municipality_id, created_at)
SELECT id, municipality_id, created_at
FROM users
WHERE municipality_id IS NOT NULL
ON CONFLICT DO NOTHING;

COMMIT;
