-- One target model for the sales hub (lib/targets.ts):
--   * price  = the product's selling price in Daftra (daftra_products.list_price, net of VAT) via products.daftra_product_id
--   * owner  = products.rep_id: exactly one responsible rep per product; every sale and every target of the product is his
--   * sales_targets         : annual target per product (the owner types money or units; `basis` says which one)
--   * sales_target_months   : the rep's split of a product's annual target over the months
--   * sales_target_clinics  : the rep's split of a product's month over clinics
-- The old workflow (rep_target_*, forecast_*, rep_products, users.assigned_product_id, products.unit_price) is migrated
-- into these tables and dropped. scripts/migrate.mjs runs this whole file in one transaction; every data step is
-- guarded so a re-run on a database that already has the new model does nothing.

-- 1) New columns and tables ------------------------------------------------------------------------------------------
ALTER TABLE products ADD COLUMN IF NOT EXISTS rep_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS daftra_product_id bigint; -- no FK: the sync replaces daftra_products
CREATE INDEX IF NOT EXISTS products_rep_idx ON products(rep_id) WHERE rep_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sales_targets (
  year int NOT NULL CHECK (year BETWEEN 2000 AND 2099),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  basis text NOT NULL CHECK (basis IN ('amount','units')),
  value numeric(14,2) NOT NULL CHECK (value >= 0),
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (year, product_id)
);
CREATE TABLE IF NOT EXISTS sales_target_months (
  month date NOT NULL CHECK (EXTRACT(day FROM month) = 1),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  basis text NOT NULL CHECK (basis IN ('amount','units')),
  value numeric(14,2) NOT NULL CHECK (value >= 0),
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, product_id)
);
CREATE TABLE IF NOT EXISTS sales_target_clinics (
  month date NOT NULL CHECK (EXTRACT(day FROM month) = 1),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  clinic_id uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  basis text NOT NULL CHECK (basis IN ('amount','units')),
  value numeric(14,2) NOT NULL CHECK (value > 0),
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, product_id, clinic_id)
);
CREATE INDEX IF NOT EXISTS sales_target_clinics_clinic_idx ON sales_target_clinics(clinic_id);

-- 2) Data migration (only while the old tables exist) ----------------------------------------------------------------
DO $$
DECLARE conflicts text;
BEGIN
  IF to_regclass('public.rep_products') IS NULL THEN RETURN; END IF;

  -- 2a) old ownership: the rep's main product (prio 0) and his extra products (prio 1); only active reps sold
  CREATE TEMP TABLE m_old ON COMMIT DROP AS
    SELECT u.id AS rep_id, u.assigned_product_id AS product_id, 0 AS prio, u.created_at, u.active
      FROM users u WHERE u.role = 'sales_rep' AND u.assigned_product_id IS NOT NULL
    UNION
    SELECT rp.rep_id, rp.product_id, 1, u.created_at, u.active FROM rep_products rp JOIN users u ON u.id = rp.rep_id WHERE u.role = 'sales_rep';

  -- one owner per product: the active rep whose main product it is, else the earliest rep_products row
  -- (rep_products has no timestamp: earliest = the rep created first, then the lower id)
  UPDATE products p SET rep_id = o.rep_id
    FROM (SELECT DISTINCT ON (product_id) product_id, rep_id FROM m_old WHERE active
          ORDER BY product_id, prio, created_at, rep_id) o
   WHERE p.id = o.product_id AND p.rep_id IS NULL;

  SELECT string_agg(format('%s: kept %s, dropped %s', pr.name, ku.name, x.dropped), E'\n') INTO conflicts
    FROM (SELECT m.product_id, string_agg(u.name, ', ' ORDER BY u.name) AS dropped FROM m_old m JOIN users u ON u.id = m.rep_id
           JOIN products p ON p.id = m.product_id WHERE m.active AND m.rep_id IS DISTINCT FROM p.rep_id GROUP BY m.product_id) x
    JOIN products pr ON pr.id = x.product_id LEFT JOIN users ku ON ku.id = pr.rep_id;
  IF conflicts IS NOT NULL THEN RAISE NOTICE E'089 ownership conflicts (one owner kept per product):\n%', conflicts; END IF;

  -- 2b) Daftra price link: the Daftra product whose name is an item mapped to the product, or that the product's name
  -- matches (as daftra_sales_v does), with the most invoice lines; a priced one first.
  UPDATE products p SET daftra_product_id = c.id
    FROM (SELECT DISTINCT ON (p2.id) p2.id AS product_id, dp.id
            FROM products p2 JOIN daftra_products dp ON
                 EXISTS (SELECT 1 FROM daftra_item_products m WHERE m.product_id = p2.id AND m.item_key = lower(btrim(dp.name)))
              OR dp.name ~* ('(^|[^[:alnum:]])' || regexp_replace(p2.name, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '([^[:alnum:]]|$)')
           ORDER BY p2.id, (dp.list_price > 0) DESC,
                    (SELECT count(*) FROM daftra_invoice_items it WHERE lower(btrim(it.item)) = lower(btrim(dp.name))) DESC, dp.id) c
   WHERE p.id = c.product_id AND p.daftra_product_id IS NULL;

  -- 2c) each rep's split across his old products: the last 12 months of Daftra sales of each product (equal if none)
  CREATE TEMP TABLE m_sales ON COMMIT DROP AS
    SELECT product_id, sum(value)::numeric AS v FROM daftra_sales_v
     WHERE product_id IS NOT NULL AND invoice_date > (now() AT TIME ZONE 'Asia/Riyadh')::date - 365 GROUP BY product_id;
  CREATE TEMP TABLE m_share ON COMMIT DROP AS
    SELECT r.rep_id, r.product_id,
           CASE WHEN sum(COALESCE(s.v, 0)) OVER w > 0 THEN COALESCE(s.v, 0) / sum(COALESCE(s.v, 0)) OVER w
                ELSE 1.0 / count(*) OVER w END AS share
      FROM (SELECT DISTINCT rep_id, product_id FROM m_old) r LEFT JOIN m_sales s ON s.product_id = r.product_id
    WINDOW w AS (PARTITION BY r.rep_id);

  -- 2d) annual targets: (a) the per-product lines of the year, else (b) the annual amount split by m_share
  CREATE TEMP TABLE m_annual ON COMMIT DROP AS
    SELECT t.rep_id, t.period::int AS year, t.product_id, t.mode AS basis,
           (CASE WHEN t.mode = 'units' THEN t.quantity ELSE t.amount END)::numeric AS value, t.amount::numeric AS amount
      FROM rep_target_products t WHERE length(t.period) = 4
    UNION ALL
    SELECT y.rep_id, y.year, s.product_id, 'amount', round(y.annual_amount * s.share, 2), round(y.annual_amount * s.share, 2)
      FROM rep_target_years y JOIN m_share s ON s.rep_id = y.rep_id
     WHERE NOT EXISTS (SELECT 1 FROM rep_target_products t WHERE t.rep_id = y.rep_id AND t.period = y.year::text);
  -- several reps' targets on one product add up (all in units when every part was units, otherwise in money)
  INSERT INTO sales_targets(year, product_id, basis, value)
    SELECT year, product_id, CASE WHEN bool_and(basis = 'units') THEN 'units' ELSE 'amount' END,
           CASE WHEN bool_and(basis = 'units') THEN sum(value) ELSE sum(amount) END
      FROM m_annual GROUP BY year, product_id HAVING sum(value) > 0
  ON CONFLICT DO NOTHING;

  -- 2e) month targets of a rep with any month data that year: the owner's month override, else the approved annual
  -- distribution, else 0 (as the old rule read them), split per product by that month's product lines or by m_share
  CREATE TEMP TABLE m_rep_month ON COMMIT DROP AS
    SELECT ry.rep_id, m::date AS month,
           COALESCE((SELECT o.amount FROM rep_target_overrides o WHERE o.rep_id = ry.rep_id AND o.month = m::date),
                    (SELECT tm.amount FROM rep_target_versions v JOIN rep_target_months tm ON tm.version_id = v.id
                      WHERE v.rep_id = ry.rep_id AND v.level = 'annual' AND v.status = 'approved' AND tm.month = m::date
                      ORDER BY v.version DESC LIMIT 1), 0)::numeric AS amount
      FROM (SELECT rep_id, year FROM rep_target_overrides
            UNION SELECT rep_id, year FROM rep_target_versions WHERE level = 'annual' AND status = 'approved') ry
      CROSS JOIN LATERAL generate_series(make_date(ry.year, 1, 1), make_date(ry.year, 12, 1), interval '1 month') m;
  CREATE TEMP TABLE m_month ON COMMIT DROP AS
    SELECT t.rep_id, (t.period || '-01')::date AS month, t.product_id, t.mode AS basis,
           (CASE WHEN t.mode = 'units' THEN t.quantity ELSE t.amount END)::numeric AS value, t.amount::numeric AS amount
      FROM rep_target_products t WHERE length(t.period) = 7
    UNION ALL
    SELECT rm.rep_id, rm.month, s.product_id, 'amount', round(rm.amount * s.share, 2), round(rm.amount * s.share, 2)
      FROM m_rep_month rm
      JOIN LATERAL (SELECT a.product_id, a.amount / NULLIF(sum(a.amount) OVER (), 0) AS share FROM m_annual a
                     WHERE a.rep_id = rm.rep_id AND a.year = EXTRACT(year FROM rm.month)::int) s ON s.share IS NOT NULL
     WHERE NOT EXISTS (SELECT 1 FROM rep_target_products t WHERE t.rep_id = rm.rep_id AND t.period = to_char(rm.month, 'YYYY-MM'));
  INSERT INTO sales_target_months(month, product_id, basis, value)
    SELECT month, product_id, CASE WHEN bool_and(basis = 'units') THEN 'units' ELSE 'amount' END,
           CASE WHEN bool_and(basis = 'units') THEN sum(value) ELSE sum(amount) END
      FROM m_month mm
     WHERE EXISTS (SELECT 1 FROM sales_targets st WHERE st.product_id = mm.product_id AND st.year = EXTRACT(year FROM mm.month)::int)
     GROUP BY month, product_id
  ON CONFLICT DO NOTHING;

  -- 2f) clinic split: the latest approved monthly breakdown of each rep and month (quantities → units)
  INSERT INTO sales_target_clinics(month, product_id, clinic_id, basis, value)
    SELECT v.month, l.product_id, COALESCE(c.merged_into, l.clinic_id), 'units', sum(l.quantity)
      FROM rep_target_versions v JOIN rep_target_lines l ON l.version_id = v.id JOIN clinics c ON c.id = l.clinic_id
     WHERE v.level = 'monthly' AND v.status = 'approved'
       AND v.version = (SELECT max(x.version) FROM rep_target_versions x WHERE x.rep_id = v.rep_id AND x.month = v.month
                          AND x.level = 'monthly' AND x.status = 'approved')
     GROUP BY v.month, l.product_id, COALESCE(c.merged_into, l.clinic_id)
  ON CONFLICT DO NOTHING;
END $$;

-- 3) Sales attribution: one owner per product, so a live line goes whole (n = 1) to products.rep_id while he is an
-- active rep. Frozen rows of closed months keep the attribution they were frozen with. Same columns as 078.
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
  SELECT p.rep_id, 1::bigint AS n FROM products p JOIN users u ON u.id = p.rep_id AND u.role = 'sales_rep' AND u.active
  WHERE NOT fz.frozen AND p.id = pr.product_id
) r ON true
WHERE it.quantity > 0 AND k.f > 0;

-- 4) Drop the old model (plain DROP: a dependency left behind stops the deploy instead of vanishing silently) ---------
DROP TABLE IF EXISTS forecast_events;
DROP TABLE IF EXISTS forecast_late_exceptions;
DROP TABLE IF EXISTS forecast_lines;
DROP TABLE IF EXISTS forecast_versions;
DROP TABLE IF EXISTS forecast_prices;
DROP TABLE IF EXISTS forecast_months;
DROP TABLE IF EXISTS rep_target_lines;
DROP TABLE IF EXISTS rep_target_months;
DROP TABLE IF EXISTS rep_target_versions;
DROP TABLE IF EXISTS rep_target_overrides;
DROP TABLE IF EXISTS rep_target_products;
DROP TABLE IF EXISTS rep_target_years;
DROP FUNCTION IF EXISTS guard_target_approved();
DROP FUNCTION IF EXISTS guard_target_children();
DROP TABLE IF EXISTS rep_products;
ALTER TABLE users DROP CONSTRAINT IF EXISTS rep_requires_product;
ALTER TABLE users DROP COLUMN IF EXISTS assigned_product_id;
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_unit_price_check;
ALTER TABLE products DROP COLUMN IF EXISTS unit_price;
