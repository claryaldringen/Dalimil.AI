-- Memberships replace users.municipality_id (step 2 of 2; step 1 is
-- 2026-12-08-municipality-members.sql, which copied the links over).
ALTER TABLE users DROP COLUMN IF EXISTS municipality_id;
