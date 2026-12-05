-- Daily rep visit reports (PDF, 23:45 Riyadh): one live library file per rep and day, replaced in place when rebuilt,
-- and one owner notice per day (visit_daily_report joins the daily kinds of migration 077's unique index).
SET LOCAL lock_timeout = '15s';

CREATE UNIQUE INDEX IF NOT EXISTS library_files_daily_report_unique
  ON library_files(source_id)
  WHERE source_kind = 'visit_daily_report' AND deleted_at IS NULL;

DROP INDEX IF EXISTS task_notifications_daily_job_unique;
CREATE UNIQUE INDEX task_notifications_daily_job_unique
  ON task_notifications(user_id, kind, notification_date)
  WHERE kind IN ('morning_summary','smart_daily','sales_pace','report_week','report_month','report_drop','week_wrap','plan_remind','visit_weekly_report','visit_daily_report')
    AND task_id IS NULL AND plan_id IS NULL AND calendar_event_id IS NULL AND notification_date IS NOT NULL;
