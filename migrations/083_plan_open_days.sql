-- Weekly plans: Friday and Saturday are closed. A rep can open one of them for his own plan; once opened the day
-- behaves like a work day (visits may be planned on it). New table only, nothing existing is changed or locked.
SET LOCAL lock_timeout = '15s';

CREATE TABLE IF NOT EXISTS plan_open_days (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day),
  CONSTRAINT plan_open_days_weekend CHECK (extract(dow FROM day) IN (5, 6))
);

-- the per-class monthly visit requirement (A/B/C) that the plan screens count against
INSERT INTO plan_frequencies(classification, visits_per_month) VALUES ('A', 4), ('B', 2), ('C', 1) ON CONFLICT DO NOTHING;
