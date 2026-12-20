-- Which rep owned each product from which month, so the targets sent to «المالية» keep each past month's owner when a
-- product moves to another rep (commissions are paid by them). Seeded with today's owners from 2000-01, so nothing that
-- was exported before changes; every change of owner from now on adds a row from the month it was made.
CREATE TABLE IF NOT EXISTS product_owner_history (
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  valid_from date NOT NULL CHECK (extract(day FROM valid_from) = 1),
  rep_id uuid REFERENCES users(id) ON DELETE SET NULL,
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, valid_from)
);
INSERT INTO product_owner_history(product_id, valid_from, rep_id)
SELECT id, DATE '2000-01-01', rep_id FROM products
ON CONFLICT (product_id, valid_from) DO NOTHING;
