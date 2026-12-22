-- A partial return reduces the product that was returned, not every line of the invoice.
--
-- Until now the sales view (daftra_sales_v, last defined in 089) knew a return only as the invoice's refund amount and
-- took the same share (1 − refund / total) off every line: an invoice of two products, one of them returned in full,
-- showed both products short. The sync now also stores Daftra's return documents (credit notes and refund receipts)
-- with their lines, and the view takes a returned line off the product it names.
--
-- Rules of the new view (same columns, names and types as before):
--   * Only return lines that Daftra links to the invoice (orig_id) are used, matched to the invoice's lines by Daftra
--     product (by item name when a line has no product).
--   * The deduction stays in the invoice's own month and on the invoice's own lines, exactly where the refund share
--     has always been taken, so the frozen attribution of closed months (daftra_sales_attrib) keeps crediting the same
--     rep, and no month gains or loses a total it did not have before: only the split between the products of one
--     invoice changes.
--   * An invoice's refund is deducted once. What the stored return lines take off (incl. VAT) is compared with the
--     invoice's refund: the part they cover comes off the returned lines; whatever refund is left (a return whose
--     detail Daftra did not give, a return line that matches no invoice line) keeps coming off every line by share,
--     as before. When the stored lines would take more than the refund (the same return listed twice, …) they are
--     ignored for that invoice and the old share applies to it alone.
--   * With no return stored for an invoice (before the first sync after this migration, or when its detail failed)
--     the figures are exactly what they were.
-- Safe to run twice: IF NOT EXISTS / OR REPLACE only, no data is rewritten.

CREATE TABLE IF NOT EXISTS daftra_returns (
  id bigint PRIMARY KEY,
  doc_date date NOT NULL,
  client_id bigint,
  client_name text NOT NULL DEFAULT '',
  orig_id bigint,                       -- the invoice it returns, when Daftra links it (no FK: the sync replaces invoices)
  net numeric(14,2) NOT NULL DEFAULT 0,
  tax numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  modified text NOT NULL DEFAULT '',
  synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS daftra_returns_orig_idx ON daftra_returns(orig_id) WHERE orig_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS daftra_return_items (
  return_id bigint NOT NULL REFERENCES daftra_returns(id) ON DELETE CASCADE,
  line integer NOT NULL,
  product_id bigint,
  item text NOT NULL DEFAULT '',
  quantity numeric(14,3) NOT NULL DEFAULT 0,
  net numeric(14,2) NOT NULL DEFAULT 0,
  tax numeric(14,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (return_id, line)
);

-- What the stored return lines take off each line of the invoice they return: the share of the line's value and of its
-- quantity (0 for a line that was not returned), and `returned_total`, what they take off the whole invoice incl. VAT.
-- One row per line of an invoice that has at least one linked return line; other invoices have no row here.
CREATE OR REPLACE VIEW daftra_return_deductions_v AS
WITH ret AS (
  SELECT r.orig_id AS invoice_id, COALESCE('p' || ri.product_id::text, 'i' || lower(btrim(ri.item))) AS key,
         sum(ri.quantity) AS quantity, sum(ri.net) AS net
  FROM daftra_returns r JOIN daftra_return_items ri ON ri.return_id = r.id
  WHERE r.orig_id IS NOT NULL
  GROUP BY 1, 2
), line AS (
  SELECT it.invoice_id, it.line, it.net + it.tax AS gross, k.key,
         sum(it.quantity) OVER w AS key_quantity, sum(it.net) OVER w AS key_net
  FROM daftra_invoice_items it
  CROSS JOIN LATERAL (SELECT COALESCE('p' || it.product_id::text, 'i' || lower(btrim(it.item))) AS key) k
  WHERE it.quantity > 0 AND it.invoice_id IN (SELECT invoice_id FROM ret)
  WINDOW w AS (PARTITION BY it.invoice_id, k.key)
), share AS (
  SELECT l.invoice_id, l.line, l.gross,
         LEAST(1, COALESCE(r.net / NULLIF(l.key_net, 0), 0))::numeric           AS value_share,
         LEAST(1, COALESCE(r.quantity / NULLIF(l.key_quantity, 0), 0))::numeric AS quantity_share
  FROM line l LEFT JOIN ret r ON r.invoice_id = l.invoice_id AND r.key = l.key
)
SELECT invoice_id, line, value_share, quantity_share,
       sum(gross * value_share) OVER (PARTITION BY invoice_id) AS returned_total
FROM share;

-- Same columns, names and types as 089; only the factor on quantity and value changes (k.f → e.quantity_f / e.value_f).
CREATE OR REPLACE VIEW daftra_sales_v AS
SELECT
  (i.id::text || '-' || it.line::text || '-' || COALESCE(r.rep_id::text, 'x'))  AS id,
  r.rep_id                                                                 AS rep_id,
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
  SELECT p.rep_id, 1::bigint AS n FROM products p JOIN users u ON u.id = p.rep_id AND u.role = 'sales_rep' AND u.active
  WHERE NOT fz.frozen AND p.id = pr.product_id
) r ON true
WHERE it.quantity > 0 AND e.value_f > 0;
