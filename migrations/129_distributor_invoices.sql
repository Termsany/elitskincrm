-- Clinics invoiced through a distributor («أجاويد») appear in Daftra under the distributor's name, so the app could not tell
-- which clinic bought: «عميل توقف عن الشراء», the doctor stages and the sample conversions all read such a clinic as silent.
-- The owner writes the clinic on each such invoice (its printed note), one clinic per invoice (his rule, 30 Dec 2026).
--   daftra_invoices.note       the invoice's printed note as text (the bank details block left out)
--   daftra_distributors        the Daftra customers that resell: only their invoices are looked at
--   daftra_invoice_ends        the end customer of one distributor invoice: a Daftra customer, or a CRM clinic that has none.
--                              'auto' rows come from the note and follow it; a 'manual' row is a person's choice and is never
--                              replaced by the sync.
-- daftra_sales_v then credits the sale to the end customer (client_id, client_name, clinic_id). Rep, product, value and every
-- other column are as in 128. Money owed stays the distributor's: receivables read daftra_invoices, not this view.
-- Rollback: recreate the view from 128, then DROP TABLE daftra_invoice_ends, daftra_distributors; ALTER TABLE daftra_invoices DROP COLUMN note;
ALTER TABLE daftra_invoices ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS daftra_distributors (
  client_id bigint PRIMARY KEY,
  added_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO daftra_distributors(client_id)
SELECT DISTINCT i.client_id FROM daftra_invoices i WHERE i.client_id IS NOT NULL AND i.client_name ~* '(جاويد|ajaw[ie]+d)'
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS daftra_invoice_ends (
  invoice_id bigint PRIMARY KEY REFERENCES daftra_invoices(id) ON DELETE CASCADE,
  client_id bigint,
  clinic_id uuid REFERENCES clinics(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('auto', 'manual')),
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  CHECK (client_id IS NOT NULL OR clinic_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS daftra_invoice_ends_client_idx ON daftra_invoice_ends(client_id);

CREATE OR REPLACE VIEW daftra_sales_v AS
SELECT
  (i.id::text || '-' || it.line::text || '-' || COALESCE(r.rep_id::text, 'x'))  AS id,
  COALESCE(moved.sales_to, r.rep_id)                                       AS rep_id,
  COALESCE(en.clinic_id, l.clinic_id, c.id)                                AS clinic_id,
  pr.product_id                                                            AS product_id,
  date_trunc('month', i.invoice_date)::date                                AS month,
  (it.quantity * e.quantity_f / COALESCE(r.n, 1))::numeric                 AS quantity,
  (it.net / it.quantity)::numeric                                          AS unit_price,
  (it.net * e.value_f / COALESCE(r.n, 1))::numeric(14,2)                   AS value,
  'approved'::text AS status, 'sale'::text AS kind, 1::smallint AS direction,
  NULL::text AS source_sale_id, NULL::text AS reason, NULL::text AS review_note,
  i.invoice_date::timestamptz AS submitted_at, i.invoice_date::timestamptz AS reviewed_at, NULL::uuid AS reviewer_id,
  i.id AS invoice_id, i.no AS invoice_no, i.invoice_date AS invoice_date, eff.client_id AS client_id,
  COALESCE((SELECT max(x.client_name) FROM daftra_invoices x WHERE x.client_id = en.client_id), (SELECT ec.name FROM clinics ec WHERE ec.id = en.clinic_id), i.client_name) AS client_name, it.item AS item
FROM daftra_invoices i
JOIN daftra_invoice_items it ON it.invoice_id = i.id
-- the refund share of the whole invoice (the rule before return lines were stored; still the fallback)
CROSS JOIN LATERAL (SELECT CASE WHEN i.payment_status = 3 OR (i.total > 0 AND i.refund >= i.total) THEN 0
                                WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END::numeric AS f) k
LEFT JOIN daftra_return_deductions_v d ON d.invoice_id = i.id AND d.line = it.line AND i.refund > 0
-- by_lines: the stored return lines explain (part of) this invoice's refund and never more than it (1 riyal of rounding);
-- rest: the share kept after the part of the refund those lines do not explain, taken off what they left of the invoice
CROSS JOIN LATERAL (SELECT d.line IS NOT NULL AND k.f > 0 AND d.returned_total > 0 AND d.returned_total <= i.refund + 1 AS by_lines,
                           CASE WHEN i.refund - d.returned_total <= 1 THEN 1
                                ELSE GREATEST(0, 1 - COALESCE((i.refund - d.returned_total) / NULLIF(i.total - d.returned_total, 0), 1)) END::numeric AS rest) u
CROSS JOIN LATERAL (SELECT CASE WHEN u.by_lines THEN (1 - d.value_share) * u.rest ELSE k.f END::numeric    AS value_f,
                           CASE WHEN u.by_lines THEN (1 - d.quantity_share) * u.rest ELSE k.f END::numeric AS quantity_f) e
-- the end customer of a distributor's invoice, when known: the sale is that customer's
LEFT JOIN daftra_invoice_ends en ON en.invoice_id = i.id
CROSS JOIN LATERAL (SELECT COALESCE(en.client_id, i.client_id) AS client_id) eff
LEFT JOIN daftra_client_links l ON l.client_id = eff.client_id
LEFT JOIN clinics c ON c.daftra_client_id = eff.client_id
LEFT JOIN daftra_item_products m ON m.item_key = lower(btrim(it.item))
LEFT JOIN LATERAL (SELECT p.id AS product_id FROM products p
                   WHERE it.item ~* ('(^|[^[:alnum:]])' || regexp_replace(p.name, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '([^[:alnum:]]|$)')
                   ORDER BY length(p.name) DESC LIMIT 1) pm ON true
CROSS JOIN LATERAL (SELECT COALESCE(m.product_id, pm.product_id, (SELECT p.id FROM products p WHERE upper(p.name) = 'PETITRA' LIMIT 1)) AS product_id) pr
CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM daftra_sales_attrib a WHERE a.invoice_id = i.id AND a.line = it.line
                                   AND a.product_id IS NOT DISTINCT FROM pr.product_id) AS frozen) fz
LEFT JOIN LATERAL (
  SELECT a.rep_id, a.n::bigint AS n FROM daftra_sales_attrib a
  WHERE fz.frozen AND a.invoice_id = i.id AND a.line = it.line AND a.rep_id IS NOT NULL
  UNION ALL
  SELECT p.rep_id, 1::bigint AS n FROM products p JOIN users u ON u.id = p.rep_id AND u.role = 'sales_rep' AND (u.active OR u.house)
  WHERE NOT fz.frozen AND p.id = pr.product_id
) r ON true
LEFT JOIN users moved ON moved.id = r.rep_id
WHERE it.quantity > 0 AND e.value_f > 0;
