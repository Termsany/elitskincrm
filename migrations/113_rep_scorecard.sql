-- «بطاقة أداء المندوب»: a month score from three elements — sales, actual visits and collection — with the owner's
-- weights (50/30/20 to start) and the number of visits expected per working day (10 to start).
--   rep_scorecard_rules: every change of the weights is a dated version that applies from the month it is made in.
--   rep_scorecards: the card the owner approved for a rep and a month, frozen with its figures, weights and cut-off
--     time, so a late payment or a later change of weights never rewrites an approved result.
-- The earlier five-part score (rep_score_weights, 074 and 111) is untouched and stays on screen as «التقييم السابق».
-- Rollback: DROP TABLE rep_scorecards, rep_scorecard_rules;
CREATE TABLE IF NOT EXISTS rep_scorecard_rules (
  id bigserial PRIMARY KEY,
  valid_from date NOT NULL CHECK (extract(day FROM valid_from) = 1),
  sales int NOT NULL CHECK (sales BETWEEN 0 AND 100),
  visits int NOT NULL CHECK (visits BETWEEN 0 AND 100),
  collection int NOT NULL CHECK (collection BETWEEN 0 AND 100),
  daily_visits int NOT NULL CHECK (daily_visits BETWEEN 1 AND 40),
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  CHECK (sales + visits + collection = 100)
);
CREATE INDEX IF NOT EXISTS rep_scorecard_rules_from_idx ON rep_scorecard_rules(valid_from DESC, set_at DESC);
INSERT INTO rep_scorecard_rules(valid_from, sales, visits, collection, daily_visits)
SELECT DATE '2000-01-01', 50, 30, 20, 10 WHERE NOT EXISTS (SELECT 1 FROM rep_scorecard_rules);

CREATE TABLE IF NOT EXISTS rep_scorecards (
  rep_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  score numeric(5,1) NOT NULL,
  card jsonb NOT NULL,
  cutoff_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rep_id, month)
);
