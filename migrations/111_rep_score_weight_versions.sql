-- The rep score weights were one row that every change overwrote, so changing them rewrote the score of every past
-- month. Each change is now a dated version: it applies from the month it is made in, and the months before it keep
-- the weights they were scored with. Seeded with today's weights from 2000-01, so no past score changes.
-- rep_score_weights stays as it is (the last weights), nothing is dropped.
-- Rollback: DROP TABLE rep_score_weight_versions;
CREATE TABLE IF NOT EXISTS rep_score_weight_versions (
  id bigserial PRIMARY KEY,
  valid_from date NOT NULL CHECK (extract(day FROM valid_from) = 1),
  plan int NOT NULL CHECK (plan BETWEEN 0 AND 100),
  coverage int NOT NULL CHECK (coverage BETWEEN 0 AND 100),
  sales int NOT NULL CHECK (sales BETWEEN 0 AND 100),
  quality int NOT NULL CHECK (quality BETWEEN 0 AND 100),
  discipline int NOT NULL CHECK (discipline BETWEEN 0 AND 100),
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rep_score_weight_versions_from_idx ON rep_score_weight_versions(valid_from DESC, set_at DESC);
INSERT INTO rep_score_weight_versions(valid_from, plan, coverage, sales, quality, discipline)
SELECT DATE '2000-01-01', plan, coverage, sales, quality, discipline FROM rep_score_weights
WHERE id = 1 AND NOT EXISTS (SELECT 1 FROM rep_score_weight_versions);
