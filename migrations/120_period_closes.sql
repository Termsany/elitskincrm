-- 120: closing a month. The owner closes a month after it ends: the month's sales and targets, and the executive report built
-- from them, are kept as they were on that day, and the month's targets stop moving (lib/period-close, lib/targets).
-- Reopening needs a reason; closing again makes a new version and the earlier closed version stays as it was.
-- One row per closed version of a month; a month is closed while its latest version has no reopened_at.
-- Nothing in existing tables is changed. Rollback: DROP TABLE period_closes;
CREATE TABLE IF NOT EXISTS period_closes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month         date NOT NULL CHECK (extract(day FROM month) = 1),
  version       int  NOT NULL CHECK (version > 0),
  closed_at     timestamptz NOT NULL DEFAULT now(),
  closed_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  cutoff        date NOT NULL,
  snapshot      jsonb NOT NULL,
  reopened_at   timestamptz,
  reopened_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  reopen_reason text,
  UNIQUE (month, version),
  CHECK ((reopened_at IS NULL) = (reopen_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS period_closes_one_closed ON period_closes (month) WHERE reopened_at IS NULL;
