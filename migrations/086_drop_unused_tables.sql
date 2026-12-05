-- Phase 6 cleanup: tables nothing in the app reads or writes any more.
-- Plain DROP (no CASCADE): if a view, function or foreign key still depends on one of these, the migration fails
-- and the deploy stops instead of silently taking the dependent object with it.
--   plan_revisions (007), rep_cities (074): never used.
--   rep_monthly_sales (017): emptied by 039; replaced by rep_target_years and Daftra sales.
--   product_html_files (054): already moved into product_brochures and dropped by 055.
--   notifications (003): legacy feed; the live one is task_notifications.
--   targets (001): legacy product targets; never written.
--   forecast_targets, forecast_sales (037): manual targets/sales emptied by 039; sales now come from Daftra (daftra_sales_v).
DROP TABLE IF EXISTS plan_revisions;
DROP TABLE IF EXISTS rep_cities;
DROP TABLE IF EXISTS rep_monthly_sales;
DROP TABLE IF EXISTS product_html_files;
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS targets;
DROP TABLE IF EXISTS forecast_targets;
DROP TABLE IF EXISTS forecast_sales;
