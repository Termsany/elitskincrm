-- «العهدة»: what the owner hands a rep. Balances are never stored; src/lib/custody.ts computes them from these rows.
-- custody_moves: cash and product movements. A 'settle' row closes the period of its kind: later balances count
-- only rows after the latest settle of that kind (its amount / qty is the balance at closing, kept for history).
CREATE TABLE IF NOT EXISTS custody_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rep_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('cash','product')),
  direction text NOT NULL CHECK (direction IN ('issue','return','adjust','settle')),
  move_date date NOT NULL,
  amount numeric(12,2),
  product_id uuid REFERENCES products(id),
  qty integer,
  note text NOT NULL DEFAULT '',
  file_name text,
  file_path text,
  mime_type text,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  CONSTRAINT custody_moves_cash_shape CHECK (kind <> 'cash' OR (
    product_id IS NULL AND qty IS NULL AND amount IS NOT NULL AND direction <> 'adjust'
    AND (amount > 0 OR (direction = 'settle' AND amount >= 0)))),
  CONSTRAINT custody_moves_product_shape CHECK (kind <> 'product' OR (
    amount IS NULL AND product_id IS NOT NULL AND qty IS NOT NULL
    AND (direction = 'settle' OR (direction = 'adjust' AND qty <> 0) OR qty > 0))),
  CONSTRAINT custody_moves_adjust_reason CHECK (direction <> 'adjust' OR length(trim(note)) >= 3),
  CONSTRAINT custody_moves_file CHECK ((file_path IS NULL) = (file_name IS NULL) AND (file_path IS NULL) = (mime_type IS NULL)),
  CONSTRAINT custody_moves_ack CHECK (acknowledged_at IS NULL OR direction = 'issue')
);
CREATE INDEX IF NOT EXISTS custody_moves_rep_idx ON custody_moves(rep_id, kind, created_at);
CREATE INDEX IF NOT EXISTS custody_moves_product_idx ON custody_moves(product_id) WHERE product_id IS NOT NULL;

-- custody_assets: one row per item handed over; returned_on set = back with the company.
CREATE TABLE IF NOT EXISTS custody_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rep_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL CHECK (length(trim(name)) >= 2),
  category text NOT NULL CHECK (category IN ('device','tablet','stand','marketing','other')),
  serial text NOT NULL DEFAULT '',
  condition text NOT NULL CHECK (condition IN ('new','good','fair','damaged')),
  issued_on date NOT NULL,
  note text NOT NULL DEFAULT '',
  issued_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  returned_on date,
  return_condition text CHECK (return_condition IN ('new','good','fair','damaged','lost')),
  return_note text NOT NULL DEFAULT '',
  returned_by uuid REFERENCES users(id),
  returned_at timestamptz,
  CONSTRAINT custody_assets_return CHECK ((returned_on IS NULL) = (return_condition IS NULL) AND (returned_on IS NULL) = (returned_by IS NULL)
    AND (returned_on IS NULL) = (returned_at IS NULL) AND (returned_on IS NULL OR returned_on >= issued_on))
);
CREATE INDEX IF NOT EXISTS custody_assets_rep_idx ON custody_assets(rep_id, returned_on);

-- A rep expense paid out of his cash custody: it reduces the custody balance and is never reimbursed to him.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_from_custody boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  ALTER TABLE expenses ADD CONSTRAINT expenses_custody_not_reimbursed CHECK (NOT (paid_from_custody AND status = 'reimbursed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS expenses_custody_idx ON expenses(rep_id, created_at) WHERE paid_from_custody;
