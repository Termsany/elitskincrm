-- A shared product (GRO): besides its one owner, a second rep sees and presents it.
-- Each rep now sees only the products he owns or shares, so the second rep has to be recorded somewhere.
-- Sales and targets stay with the owner (rep_id). shared_pct is the second rep's agreed share, kept for the day
-- sales and targets are split by it; nothing reads it yet. Rollback: ALTER TABLE products DROP COLUMN shared_rep_id, DROP COLUMN shared_pct;
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS shared_rep_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS shared_pct numeric(5,2) CHECK (shared_pct > 0 AND shared_pct < 100);
DO $$ BEGIN
  ALTER TABLE products ADD CONSTRAINT products_shared_rep_differs CHECK (shared_rep_id IS NULL OR shared_rep_id <> rep_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
