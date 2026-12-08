-- System health for the owner (lib/app-health, /admin/system): server errors and slow API requests grouped in one
-- row each, and the backups and deploys the server scripts report.
SET LOCAL lock_timeout = '15s';

-- One row per group (hash of kind, method, route and the message with its numbers taken out). The message is
-- stripped of secrets and personal data before it is stored; request bodies are never stored.
CREATE TABLE IF NOT EXISTS app_errors (
  hash text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('error','slow')),
  route text NOT NULL,
  method text NOT NULL DEFAULT '',
  message text NOT NULL DEFAULT '',
  count integer NOT NULL DEFAULT 1,
  -- slow requests: the sum and the worst of their durations
  total_ms bigint NOT NULL DEFAULT 0,
  max_ms integer NOT NULL DEFAULT 0,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  -- the count the owner's last digest reported (0: never reported), so a digest goes out only for new groups or a spike
  reported_count integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS app_errors_recent_idx ON app_errors(kind, last_seen DESC);

-- Backups and deploys, written by scripts/backup-db.sh, scripts/backup-uploads.sh and scripts/auto-deploy.sh on the server
CREATE TABLE IF NOT EXISTS ops_runs (
  id bigserial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('backup_daily','backup_predeploy','backup_uploads','deploy')),
  ok boolean NOT NULL,
  detail text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_runs_recent_idx ON ops_runs(kind, at DESC);

-- the owner's errors digest and stale-backup notice: at most one a day each
DROP INDEX IF EXISTS task_notifications_daily_job_unique;
CREATE UNIQUE INDEX task_notifications_daily_job_unique
  ON task_notifications(user_id, kind, notification_date)
  WHERE kind IN ('morning_summary','smart_daily','sales_pace','report_week','report_month','report_drop','week_wrap','plan_remind','visit_weekly_report','visit_daily_report','exec_monthly_report','report_alert','a_doctor_unvisited','sales_opportunity','app_errors','backup_stale')
    AND task_id IS NULL AND plan_id IS NULL AND calendar_event_id IS NULL AND notification_date IS NOT NULL;
