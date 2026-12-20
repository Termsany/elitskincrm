-- 107: the history of annual target changes. One row per confirmed change (set, reduce, delete) with the product's whole
-- year before and after it: the annual target, the typed months and the clinic split. Append-only: nothing in the app
-- updates or deletes these rows, and there is no cascade from products or users, so an explicit «حذف الهدف» never loses
-- what was there. Existing target rows are not touched by this migration.
CREATE TABLE IF NOT EXISTS sales_target_changes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  changed_at  timestamptz NOT NULL DEFAULT now(),
  changed_by  uuid,
  action      text NOT NULL CHECK (action IN ('set_annual', 'delete_annual')),
  year        int  NOT NULL CHECK (year BETWEEN 2000 AND 2099),
  product_id  uuid NOT NULL,
  before      jsonb NOT NULL,
  after       jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS sales_target_changes_product_idx ON sales_target_changes (product_id, year, changed_at DESC);
