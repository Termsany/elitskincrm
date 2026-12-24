-- 119: numbered versions of the annual targets. sales_target_changes already keeps the year before and after every
-- confirmed change; each row now is a version of that product's year: its number, why it was made, who approved it and when
-- (changed_by, changed_at — the version is in force from that moment).
-- A target set before the history existed (107) gets a base version from what it holds today, so every target has one.
-- Only numbering is added to existing rows; no figure in them is changed and nothing is deleted.
-- Rollback: DROP INDEX sales_target_changes_version_uq; ALTER TABLE sales_target_changes DROP COLUMN version, DROP COLUMN reason;
--           (the base versions stay as ordinary history rows: reason = 'نسخة الأساس عند بدء ترقيم النسخ').
ALTER TABLE sales_target_changes ADD COLUMN IF NOT EXISTS version int;
ALTER TABLE sales_target_changes ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT '';

INSERT INTO sales_target_changes(changed_at, changed_by, action, year, product_id, before, after, version, reason)
SELECT t.updated_at, t.set_by, 'set_annual', t.year, t.product_id,
  jsonb_build_object('annual', NULL, 'months', '[]'::jsonb, 'clinics', '[]'::jsonb),
  jsonb_build_object(
    'annual', jsonb_build_object('basis', t.basis, 'value', t.value::float8),
    'months', COALESCE((SELECT jsonb_agg(jsonb_build_object('month', to_char(m.month, 'YYYY-MM'), 'basis', m.basis, 'value', m.value::float8) ORDER BY m.month)
                        FROM sales_target_months m WHERE m.product_id = t.product_id AND extract(year FROM m.month)::int = t.year), '[]'::jsonb),
    'clinics', COALESCE((SELECT jsonb_agg(jsonb_build_object('month', to_char(k.month, 'YYYY-MM'), 'clinic_id', k.clinic_id, 'basis', k.basis, 'value', k.value::float8) ORDER BY k.month, k.clinic_id)
                         FROM sales_target_clinics k WHERE k.product_id = t.product_id AND extract(year FROM k.month)::int = t.year), '[]'::jsonb)),
  1, 'نسخة الأساس عند بدء ترقيم النسخ'
FROM sales_targets t
WHERE NOT EXISTS (SELECT 1 FROM sales_target_changes c WHERE c.product_id = t.product_id AND c.year = t.year);

UPDATE sales_target_changes c SET version = x.n
FROM (SELECT id, row_number() OVER (PARTITION BY product_id, year ORDER BY changed_at, id)::int n FROM sales_target_changes) x
WHERE x.id = c.id AND c.version IS NULL;

ALTER TABLE sales_target_changes ALTER COLUMN version SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS sales_target_changes_version_uq ON sales_target_changes (product_id, year, version);
