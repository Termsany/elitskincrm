-- The company books live in «المالية» (its own database). What was left of them here is dropped.
-- Plain DROP (no CASCADE): if a view, function or foreign key still depends on one of these, the migration fails
-- and the deploy stops instead of silently taking the dependent object with it.

-- The allowed discount % behind the owner's discount alerts was the only live value in fin_settings: it moves here.
CREATE TABLE IF NOT EXISTS sales_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  max_discount_pct numeric(5,2) NOT NULL DEFAULT 15 CHECK (max_discount_pct >= 0 AND max_discount_pct <= 90),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DO $$
BEGIN
  IF to_regclass('public.fin_settings') IS NOT NULL THEN
    INSERT INTO sales_settings(id, max_discount_pct)
      SELECT 1, LEAST(90, GREATEST(0, max_discount_pct)) FROM fin_settings WHERE id = 1
      ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
INSERT INTO sales_settings(id) VALUES (1) ON CONFLICT DO NOTHING;

-- CRM-side planning for the old finance hub (049, 050, 056): nothing writes or reads these any more.
DROP TABLE IF EXISTS fin_plans;
DROP TABLE IF EXISTS fin_account_overrides;
DROP TABLE IF EXISTS fin_fixed_expenses;
DROP TABLE IF EXISTS fin_audit_reviews;
DROP TABLE IF EXISTS fin_goals;
DROP TABLE IF EXISTS fin_settings;

-- Daftra mirrors that only served the books (049): purchases, customer payments, chart of accounts, expenses/incomes.
-- Kept: daftra_invoices, daftra_invoice_items, daftra_products, daftra_sync, daftra_client_links, daftra_client_branches,
-- daftra_item_products, daftra_sales_attrib, collection_followups.
DROP TABLE IF EXISTS daftra_purchase_items;
DROP TABLE IF EXISTS daftra_purchases;
DROP TABLE IF EXISTS daftra_client_payments;
DROP TABLE IF EXISTS daftra_cash_entries;
DROP TABLE IF EXISTS daftra_accounts;

-- Daftra product cost and stock served the P&L and pricing only; the sales hub reads id, name and list_price.
ALTER TABLE daftra_products DROP COLUMN IF EXISTS buy_price;
ALTER TABLE daftra_products DROP COLUMN IF EXISTS average_cost;
ALTER TABLE daftra_products DROP COLUMN IF EXISTS min_price;
ALTER TABLE daftra_products DROP COLUMN IF EXISTS stock;
ALTER TABLE daftra_products DROP COLUMN IF EXISTS track_stock;
