-- «المخزون»: what Daftra says is on hand per item, read with the product list the sync already fetches.
-- NULL = Daftra did not send the figure (or the item does not track stock): the screen says so instead of showing 0.
-- Nothing is written to Daftra. Rollback: ALTER TABLE daftra_products DROP COLUMN stock_balance, DROP COLUMN track_stock, DROP COLUMN low_stock;
ALTER TABLE daftra_products ADD COLUMN IF NOT EXISTS stock_balance numeric(14,3);
ALTER TABLE daftra_products ADD COLUMN IF NOT EXISTS track_stock boolean;
ALTER TABLE daftra_products ADD COLUMN IF NOT EXISTS low_stock numeric(14,3);
