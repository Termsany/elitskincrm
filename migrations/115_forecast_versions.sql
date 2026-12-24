-- «التوقع المعتمد»: the month's sales forecast the owner approved, frozen with the figures, the stage chances and the
-- moment it was made, so a later change of an opportunity or of a chance never moves it (it stays 851,160).
-- Every approval is a new row; the last one of a month is the one in force and the earlier ones are kept.
-- Rollback: DROP TABLE forecast_versions;
CREATE TABLE IF NOT EXISTS forecast_versions (
  id bigserial PRIMARY KEY,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  low numeric(14,2) NOT NULL,
  base numeric(14,2) NOT NULL,
  high numeric(14,2) NOT NULL,
  actual_at_freeze numeric(14,2) NOT NULL,
  clinics jsonb NOT NULL,          -- [{clinic_id, clinic, forecast}] in the base scenario
  probs jsonb NOT NULL,
  note text NOT NULL DEFAULT '',
  frozen_by uuid REFERENCES users(id) ON DELETE SET NULL,
  frozen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS forecast_versions_month_idx ON forecast_versions(month, frozen_at DESC);
