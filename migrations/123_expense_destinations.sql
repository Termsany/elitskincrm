-- Fixed travel destinations: a rep's regular trips have one agreed amount each, so the rep picks the place and the
-- amount is set by the system. The owner edits the list in «البنود والسقوف».
CREATE TABLE IF NOT EXISTS expense_destinations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES expense_categories(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 60),
  amount numeric(10,2) NOT NULL CHECK (amount > 0 AND amount <= 100000),
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS expense_destinations_name_idx ON expense_destinations (category_id, lower(btrim(name)));

ALTER TABLE expenses ADD COLUMN IF NOT EXISTS destination_id uuid REFERENCES expense_destinations(id);
CREATE INDEX IF NOT EXISTS expenses_destination_idx ON expenses (rep_id, destination_id, expense_date) WHERE destination_id IS NOT NULL;

INSERT INTO expense_destinations(category_id, name, amount, sort)
SELECT c.id, v.name, v.amount, v.sort
FROM expense_categories c, (VALUES ('الجبيل', 150, 1), ('الأحساء', 200, 2), ('حفر الباطن', 400, 3), ('الرياض', 400, 4)) AS v(name, amount, sort)
WHERE c.code = 'travel'
ON CONFLICT DO NOTHING;
