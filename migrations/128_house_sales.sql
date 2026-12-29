-- «eliteSkin»: a fixed company line that takes the sales of reps who no longer sell. It is a row in users so every sales
-- screen can credit it like a rep, but it is not an account: always inactive, no usable password, never listed as a rep.
-- users.sales_to points a rep's sales at it. The view follows the pointer; frozen attribution, invoices and visits are not
-- rewritten, so clearing the pointer puts everything back. The owner makes each move himself (lib/house).
ALTER TABLE users ADD COLUMN house boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN sales_to uuid REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE users ADD CONSTRAINT house_is_not_an_account CHECK (NOT house OR (role::text = 'sales_rep' AND NOT active AND sales_to IS NULL));
ALTER TABLE users ADD CONSTRAINT moved_rep_is_stopped CHECK (sales_to IS NULL OR (role::text = 'sales_rep' AND NOT active AND sales_to <> id));
CREATE UNIQUE INDEX users_one_house ON users (house) WHERE house;

INSERT INTO users(name, email, password_hash, role, active, house) VALUES ('eliteSkin', 'eliteskin-line@house.invalid', '!', 'sales_rep', false, true);

-- what each move changed, so it can be undone exactly
CREATE TABLE house_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rep_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  was_active boolean NOT NULL,
  product_ids uuid[] NOT NULL DEFAULT '{}',
  moved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  moved_at timestamptz NOT NULL DEFAULT now(),
  undone_by uuid REFERENCES users(id) ON DELETE SET NULL,
  undone_at timestamptz
);
CREATE UNIQUE INDEX house_moves_open ON house_moves (rep_id) WHERE undone_at IS NULL;

-- Same columns as 108. Two changes: a product owned by the house line is credited to it, and a rep's sales (frozen or live)
-- go where users.sales_to says. The id keeps the stored rep, so two reps merged on one line stay two rows.
CREATE OR REPLACE VIEW daftra_sales_v AS
SELECT
  (i.id::text || '-' || it.line::text || '-' || COALESCE(r.rep_id::text, 'x'))  AS id,
  COALESCE(moved.sales_to, r.rep_id)                                       AS rep_id,
  COALESCE(l.clinic_id, c.id)                                              AS clinic_id,
  pr.product_id                                                            AS product_id,
  date_trunc('month', i.invoice_date)::date                                AS month,
  (it.quantity * e.quantity_f / COALESCE(r.n, 1))::numeric                 AS quantity,
  (it.net / it.quantity)::numeric                                          AS unit_price,
  (it.net * e.value_f / COALESCE(r.n, 1))::numeric(14,2)                   AS value,
  'approved'::text AS status, 'sale'::text AS kind, 1::smallint AS direction,
  NULL::text AS source_sale_id, NULL::text AS reason, NULL::text AS review_note,
  i.invoice_date::timestamptz AS submitted_at, i.invoice_date::timestamptz AS reviewed_at, NULL::uuid AS reviewer_id,
  i.id AS invoice_id, i.no AS invoice_no, i.invoice_date AS invoice_date, i.client_id AS client_id, i.client_name AS client_name, it.item AS item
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
LEFT JOIN daftra_client_links l ON l.client_id = i.client_id
LEFT JOIN clinics c ON c.daftra_client_id = i.client_id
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
