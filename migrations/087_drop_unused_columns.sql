-- Phase 6 cleanup: columns nothing in the app reads any more. Plain DROP (no CASCADE), so a hidden dependency fails loudly.
--   plans.target_visits, plans.template_name (008); plans.cycle, plan_items.cycle (009): never read.
--   task_notifications.resolved_by (032): never written or read.
--   users.annual_sales_target (017): a mirror of rep_target_years.annual_amount, which every screen reads.
--   products.brochure_* (019): the single brochure moved into product_brochures in 041.
ALTER TABLE plans DROP COLUMN IF EXISTS target_visits;
ALTER TABLE plans DROP COLUMN IF EXISTS template_name;
ALTER TABLE plans DROP COLUMN IF EXISTS cycle;
ALTER TABLE plan_items DROP COLUMN IF EXISTS cycle;
ALTER TABLE task_notifications DROP COLUMN IF EXISTS resolved_by;
ALTER TABLE users DROP COLUMN IF EXISTS annual_sales_target;
ALTER TABLE products DROP COLUMN IF EXISTS brochure_data;
ALTER TABLE products DROP COLUMN IF EXISTS brochure_name;
ALTER TABLE products DROP COLUMN IF EXISTS brochure_mime;
