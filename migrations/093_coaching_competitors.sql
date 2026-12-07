-- Field coaching rides: the owner or the sales manager rides along with a rep for a day and writes one structured report.
CREATE TABLE IF NOT EXISTS coaching_rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rep_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  coach_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ride_date date NOT NULL,
  strengths text NOT NULL DEFAULT '',
  development text NOT NULL DEFAULT '',
  overall smallint CHECK (overall BETWEEN 1 AND 4),
  -- the agreed actions while the ride is a draft ([{title, due}]); sharing turns each into a task (tasks.coaching_ride_id)
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'shared')),
  shared_at timestamptz,
  acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'draft' OR shared_at IS NOT NULL),
  CHECK (acknowledged_at IS NULL OR status = 'shared')
);
CREATE UNIQUE INDEX IF NOT EXISTS coaching_rides_day_unique ON coaching_rides(coach_id, rep_id, ride_date);
CREATE INDEX IF NOT EXISTS coaching_rides_rep_idx ON coaching_rides(rep_id, ride_date DESC);

-- the rep's visits of that day the coach attended
CREATE TABLE IF NOT EXISTS coaching_ride_visits (
  ride_id uuid NOT NULL REFERENCES coaching_rides(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  PRIMARY KEY (ride_id, visit_id)
);
CREATE INDEX IF NOT EXISTS coaching_ride_visits_visit_idx ON coaching_ride_visits(visit_id);

-- one row per observed competency (the list is a code constant, lib/coaching-core); an unobserved one has no row
CREATE TABLE IF NOT EXISTS coaching_ride_scores (
  ride_id uuid NOT NULL REFERENCES coaching_rides(id) ON DELETE CASCADE,
  competency text NOT NULL,
  score smallint NOT NULL CHECK (score BETWEEN 1 AND 4),
  PRIMARY KEY (ride_id, competency)
);

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS coaching_ride_id uuid REFERENCES coaching_rides(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS tasks_coaching_ride_idx ON tasks(coaching_ride_id) WHERE coaching_ride_id IS NOT NULL;

-- Competitor intelligence: a small catalog and what reps report from visits.
CREATE TABLE IF NOT EXISTS competitor_companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS competitor_companies_name_unique ON competitor_companies(lower(btrim(name)));

CREATE TABLE IF NOT EXISTS competitor_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES competitor_companies(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  -- lib/competitors-core competitorKey(name): one key per product, so a typed name finds it
  norm_name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS competitor_products_norm_unique ON competitor_products(norm_name);

-- which of our products each competitor product competes with
CREATE TABLE IF NOT EXISTS competitor_product_targets (
  competitor_product_id uuid NOT NULL REFERENCES competitor_products(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (competitor_product_id, product_id)
);

-- other spellings merged into a product: a rep typing one of them later is matched to it
CREATE TABLE IF NOT EXISTS competitor_aliases (
  norm_name text PRIMARY KEY,
  competitor_product_id uuid NOT NULL REFERENCES competitor_products(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS visit_competitors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id uuid NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  competitor_product_id uuid REFERENCES competitor_products(id) ON DELETE RESTRICT,
  -- a name the catalog does not know yet, as typed, and its key (waiting for the owner or manager to add or merge it)
  raw_name text NOT NULL DEFAULT '',
  norm_name text NOT NULL DEFAULT '',
  usage text NOT NULL CHECK (usage IN ('current', 'tried', 'considering')),
  price numeric(10,2) CHECK (price IS NULL OR price >= 0),
  offer text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (competitor_product_id IS NOT NULL OR norm_name <> '')
);
CREATE INDEX IF NOT EXISTS visit_competitors_visit_idx ON visit_competitors(visit_id);
CREATE INDEX IF NOT EXISTS visit_competitors_product_idx ON visit_competitors(competitor_product_id) WHERE competitor_product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS visit_competitors_unknown_idx ON visit_competitors(norm_name) WHERE competitor_product_id IS NULL;
