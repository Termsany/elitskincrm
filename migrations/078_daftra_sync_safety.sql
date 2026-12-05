-- Daftra sync safety + frozen sales attribution for closed months.

-- 1) Merged clinics vs. the Daftra clinic sync (syncDaftraClinics upserts ON CONFLICT(source_key)).
-- A merged clinic that still holds a source key hands it to the clinic it was merged into when that one has none,
-- so the sync updates the kept clinic. Otherwise the key stays on the merged clinic, which the sync now skips.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT ON (d.merged_into) d.id, d.merged_into, d.source_key
           FROM clinics d JOIN clinics k ON k.id = d.merged_into
           WHERE d.source_key IS NOT NULL AND k.source_key IS NULL AND k.merged_into IS NULL
           ORDER BY d.merged_into, d.created_at
  LOOP
    UPDATE clinics SET source_key = NULL WHERE id = r.id;
    UPDATE clinics SET source_key = r.source_key WHERE id = r.merged_into;
  END LOOP;
END $$;
-- a merged clinic that an earlier sync reactivated goes back to inactive
UPDATE clinics SET active = false WHERE merged_into IS NOT NULL AND active;

-- 2) Clinic balances/collections look invoices up by customer.
CREATE INDEX IF NOT EXISTS daftra_invoices_client_idx ON daftra_invoices(client_id);

-- 3) Frozen sales attribution. One row per (invoice line, credited rep); rep_id NULL = a product with no rep.
-- n = how many reps shared the line when it was frozen. A frozen row applies only while the line still maps to the
-- same product; otherwise the line is attributed live until the next freeze replaces it.
CREATE TABLE IF NOT EXISTS daftra_sales_attrib (
  invoice_id bigint NOT NULL REFERENCES daftra_invoices(id) ON DELETE CASCADE,
  line int NOT NULL,
  month date NOT NULL,
  product_id uuid,
  rep_id uuid,
  n int NOT NULL CHECK (n > 0),
  frozen_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS daftra_sales_attrib_key ON daftra_sales_attrib(invoice_id, line, COALESCE(rep_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS daftra_sales_attrib_month_idx ON daftra_sales_attrib(month);

-- Same columns, names and types as 061; only the rep lookup changes (frozen rows first, live logic otherwise).
CREATE OR REPLACE VIEW daftra_sales_v AS
SELECT
  (i.id::text || '-' || it.line::text || '-' || COALESCE(r.rep_id::text, 'x'))  AS id,
  r.rep_id                                                                 AS rep_id,
  COALESCE(l.clinic_id, c.id)                                              AS clinic_id,
  pr.product_id                                                            AS product_id,
  date_trunc('month', i.invoice_date)::date                                AS month,
  (it.quantity * k.f / COALESCE(r.n, 1))::numeric                          AS quantity,
  (it.net / it.quantity)::numeric                                          AS unit_price,
  (it.net * k.f / COALESCE(r.n, 1))::numeric(14,2)                         AS value,
  'approved'::text AS status, 'sale'::text AS kind, 1::smallint AS direction,
  NULL::text AS source_sale_id, NULL::text AS reason, NULL::text AS review_note,
  i.invoice_date::timestamptz AS submitted_at, i.invoice_date::timestamptz AS reviewed_at, NULL::uuid AS reviewer_id,
  i.id AS invoice_id, i.no AS invoice_no, i.invoice_date AS invoice_date, i.client_id AS client_id, i.client_name AS client_name, it.item AS item
FROM daftra_invoices i
JOIN daftra_invoice_items it ON it.invoice_id = i.id
CROSS JOIN LATERAL (SELECT CASE WHEN i.payment_status = 3 OR (i.total > 0 AND i.refund >= i.total) THEN 0
                                WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END::numeric AS f) k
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
  SELECT u.id AS rep_id, count(*) OVER () AS n FROM users u
  WHERE NOT fz.frozen AND pr.product_id IS NOT NULL AND u.role = 'sales_rep' AND u.active
    AND (u.assigned_product_id = pr.product_id OR EXISTS (SELECT 1 FROM rep_products rp WHERE rp.rep_id = u.id AND rp.product_id = pr.product_id))
) r ON true
WHERE it.quantity > 0 AND k.f > 0;

-- Freezes every line of a closed month (before `cutoff`, default the current Riyadh month) that has no frozen
-- attribution for its current product, using what the live logic gives right now. Returns the number of lines frozen.
CREATE OR REPLACE FUNCTION daftra_freeze_sales_attrib(cutoff date DEFAULT NULL) RETURNS int LANGUAGE plpgsql AS $$
DECLARE lim date := COALESCE(cutoff, date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date); frozen int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('daftra_sales_attrib'));
  CREATE TEMP TABLE IF NOT EXISTS daftra_attrib_new (invoice_id bigint, line int, month date, product_id uuid, rep_id uuid) ON COMMIT DROP;
  TRUNCATE daftra_attrib_new;
  INSERT INTO daftra_attrib_new
    SELECT v.invoice_id, split_part(v.id, '-', 2)::int, v.month, v.product_id, v.rep_id
    FROM daftra_sales_v v
    WHERE v.month < lim
      AND NOT EXISTS (SELECT 1 FROM daftra_sales_attrib a WHERE a.invoice_id = v.invoice_id AND a.line = split_part(v.id, '-', 2)::int
                        AND a.product_id IS NOT DISTINCT FROM v.product_id);
  -- rows frozen for a product the line no longer maps to are replaced
  DELETE FROM daftra_sales_attrib a USING (SELECT DISTINCT invoice_id, line FROM daftra_attrib_new) x
  WHERE a.invoice_id = x.invoice_id AND a.line = x.line;
  INSERT INTO daftra_sales_attrib(invoice_id, line, month, product_id, rep_id, n)
    SELECT invoice_id, line, month, product_id, rep_id, count(*) OVER (PARTITION BY invoice_id, line) FROM daftra_attrib_new;
  SELECT count(DISTINCT (invoice_id, line)) INTO frozen FROM daftra_attrib_new;
  TRUNCATE daftra_attrib_new;
  RETURN frozen;
END $$;

-- freeze every closed month now, from the attribution in effect today
SELECT daftra_freeze_sales_attrib();
