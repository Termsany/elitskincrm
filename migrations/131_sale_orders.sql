-- «الأوردرات» (owner's request, 31 Dec 2026): an order goes rep → manager → approval (the owner) → printing → delivery, every
-- step is seen by everyone and a step that runs late shows on the owner's home.
--   daftra_products.min_price   Daftra's «أقل سعر»: read by the sync, never edited here. A price under it needs the owner's approval.
--   daftra_clients              every customer in Daftra, also those never invoiced (the invoices alone miss them)
--   order_clients               a new customer a rep typed, until the owner adds him in Daftra (then the sync links him)
--   order_price_items           which Daftra items the reps see (no row = shown when the item is linked to an active product), and the
--                               quantity from which the lowest price holds (Daftra has no field for it)
--   sale_orders / _lines / _events   the order, its prices with the list and lowest price of that moment, and every step
--   order_settings              allowed working hours per step and who prints
-- Nothing is written to Daftra. Rollback: DROP TABLE sale_order_events, sale_order_lines, sale_orders, order_settings, order_price_items,
-- order_clients, daftra_clients; ALTER TABLE daftra_products DROP COLUMN min_price;
ALTER TABLE daftra_products ADD COLUMN IF NOT EXISTS min_price numeric(14,2);

CREATE TABLE IF NOT EXISTS daftra_clients (
  id bigint PRIMARY KEY, name text NOT NULL, city text NOT NULL DEFAULT '', active boolean NOT NULL DEFAULT true,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) >= 2), city text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '', vat_no text NOT NULL DEFAULT '',
  daftra_client_id bigint, created_by uuid REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_price_items (
  daftra_product_id bigint PRIMARY KEY, shown boolean NOT NULL,
  min_qty int NOT NULL DEFAULT 1 CHECK (min_qty BETWEEN 1 AND 100000), updated_by uuid REFERENCES users(id) ON DELETE SET NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  returned_h int NOT NULL DEFAULT 8 CHECK (returned_h BETWEEN 1 AND 200), manager_h int NOT NULL DEFAULT 4 CHECK (manager_h BETWEEN 1 AND 200),
  approval_h int NOT NULL DEFAULT 4 CHECK (approval_h BETWEEN 1 AND 200), print_h int NOT NULL DEFAULT 8 CHECK (print_h BETWEEN 1 AND 200),
  deliver_h int NOT NULL DEFAULT 16 CHECK (deliver_h BETWEEN 1 AND 200), supply_h int NOT NULL DEFAULT 24 CHECK (supply_h BETWEEN 0 AND 200),
  printers uuid[] NOT NULL DEFAULT '{}'
);
INSERT INTO order_settings(id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE SEQUENCE IF NOT EXISTS sale_order_no START 1001;
CREATE TABLE IF NOT EXISTS sale_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  no bigint NOT NULL UNIQUE DEFAULT nextval('sale_order_no'),
  rep_id uuid NOT NULL REFERENCES users(id),
  daftra_client_id bigint, order_client_id uuid REFERENCES order_clients(id), client_name text NOT NULL, client_city text NOT NULL DEFAULT '',
  stage text NOT NULL DEFAULT 'manager' CHECK (stage IN ('returned','manager','approval','print','deliver','done','rejected','cancelled')),
  stage_since timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL DEFAULT '', note text NOT NULL DEFAULT '',
  short_stock boolean NOT NULL DEFAULT false,
  invoice_no text NOT NULL DEFAULT '', bill_to text NOT NULL DEFAULT 'client' CHECK (bill_to IN ('client','distributor')), received_by text NOT NULL DEFAULT '',
  client_key text, nudged_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (daftra_client_id IS NOT NULL OR order_client_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS sale_orders_client_key_idx ON sale_orders(rep_id, client_key) WHERE client_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS sale_orders_open_idx ON sale_orders(stage, stage_since);
CREATE INDEX IF NOT EXISTS sale_orders_created_idx ON sale_orders(created_at DESC);

CREATE TABLE IF NOT EXISTS sale_order_lines (
  order_id uuid NOT NULL REFERENCES sale_orders(id) ON DELETE CASCADE, line int NOT NULL,
  daftra_product_id bigint NOT NULL, name text NOT NULL,
  quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 100000), unit_price numeric(14,2) NOT NULL CHECK (unit_price > 0),
  list_price numeric(14,2) NOT NULL, floor_price numeric(14,2) NOT NULL,
  PRIMARY KEY (order_id, line)
);

CREATE TABLE IF NOT EXISTS sale_order_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES sale_orders(id) ON DELETE CASCADE,
  action text NOT NULL, from_stage text, to_stage text NOT NULL, prev_since timestamptz,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL, note text NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sale_order_events_order_idx ON sale_order_events(order_id, id);
