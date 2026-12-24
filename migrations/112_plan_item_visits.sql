-- A planned visit and the visit that was made were never linked: a plan item counted as done when the rep visited the
-- doctor any day of that week, and nobody could see which visit answered which item, or which visits had no item.
-- plan_item_visits is that link: one visit per item and one item per visit (a unique key on each side). It is made
-- automatically when exactly one item of the rep for that doctor is planned on the visit's day (and that item has
-- exactly one such visit); every other case is decided by a person on «المطابقة», with a reason. Every link and
-- unlink is kept in plan_item_visit_log, which has no foreign keys so it outlives the rows it names.
-- The plan adherence figures do not read this table yet; nothing that is shown today changes.
-- Rollback: DROP TABLE plan_item_visit_log, plan_item_visits;
CREATE TABLE IF NOT EXISTS plan_item_visits (
  plan_item_id uuid NOT NULL UNIQUE REFERENCES plan_items(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL UNIQUE REFERENCES visits(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('auto', 'manual')),
  reason text NOT NULL DEFAULT '',
  linked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (plan_item_id, visit_id)
);
CREATE TABLE IF NOT EXISTS plan_item_visit_log (
  id bigserial PRIMARY KEY,
  action text NOT NULL CHECK (action IN ('link', 'unlink')),
  plan_item_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  source text NOT NULL,
  reason text NOT NULL DEFAULT '',
  actor_id uuid,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plan_item_visit_log_visit_idx ON plan_item_visit_log(visit_id);

-- the visits already recorded: the same rule the app applies from now on (lib/plan-links)
INSERT INTO plan_item_visits(plan_item_id, visit_id, source)
SELECT c.item_id, c.visit_id, 'auto' FROM (
  SELECT v.id AS visit_id, pi.id AS item_id,
         count(*) OVER (PARTITION BY v.id) AS per_visit, count(*) OVER (PARTITION BY pi.id) AS per_item
  FROM visits v
  JOIN plan_items pi ON pi.doctor_id = v.doctor_id AND pi.planned_date = (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date
  JOIN plans p ON p.id = pi.plan_id AND p.user_id = v.sales_rep_id AND p.status::text <> 'rejected'
  WHERE v.status::text IN ('completed', 'follow_up')
) c WHERE c.per_visit = 1 AND c.per_item = 1
ON CONFLICT DO NOTHING;
