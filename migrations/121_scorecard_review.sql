-- 121: «بطاقة الأداء» gets the two steps the approval lacked.
--   rep_scorecard_reviews: the sales manager's review of a finished month's card, with his note, before the owner approves.
--   rep_scorecard_objections: a rep asks for one element of his card to be looked at again, with what he bases it on and the
--     number of the invoice, visit or receipt. The manager records a reasoned recommendation; the owner decides.
--     Accepting one reopens an approved card, so it is computed again from the corrected source.
-- Nothing in existing tables is changed. Rollback: DROP TABLE rep_scorecard_objections, rep_scorecard_reviews;
CREATE TABLE IF NOT EXISTS rep_scorecard_reviews (
  rep_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month       date NOT NULL CHECK (extract(day FROM month) = 1),
  note        text NOT NULL DEFAULT '',
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rep_id, month)
);
CREATE TABLE IF NOT EXISTS rep_scorecard_objections (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rep_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month          date NOT NULL CHECK (extract(day FROM month) = 1),
  element        text NOT NULL CHECK (element IN ('sales','visits','collection')),
  details        text NOT NULL CHECK (length(btrim(details)) >= 10),
  reference      text NOT NULL DEFAULT '',
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  recommendation text CHECK (recommendation IN ('accept','reject')),
  manager_note   text,
  manager_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  manager_at     timestamptz,
  decision_note  text,
  decided_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at     timestamptz,
  CHECK ((status = 'open') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS rep_scorecard_objections_one_open ON rep_scorecard_objections (rep_id, month, element) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS rep_scorecard_objections_month_idx ON rep_scorecard_objections (month, rep_id);
