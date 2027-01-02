-- «فوكس ليست الأطباء» (owner's request, 2 Jan 2027): the doctors the owner picks for the reps to keep visiting. One list for the
-- whole team (a doctor counts as visited by whoever saw him); every_days is how often each one is expected to be seen.
-- Rollback: DROP TABLE focus_doctors; (the two daily kinds may stay in the index).
SET LOCAL lock_timeout = '15s';

CREATE TABLE IF NOT EXISTS focus_doctors (
  doctor_id uuid PRIMARY KEY REFERENCES doctors(id) ON DELETE CASCADE,
  every_days int NOT NULL DEFAULT 14 CHECK (every_days BETWEEN 1 AND 90),
  added_by uuid REFERENCES users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now()
);

DROP INDEX IF EXISTS task_notifications_daily_job_unique;
CREATE UNIQUE INDEX task_notifications_daily_job_unique
  ON task_notifications(user_id, kind, notification_date)
  WHERE kind IN ('morning_summary','smart_daily','sales_pace','report_week','report_month','report_drop','week_wrap','plan_remind','visit_weekly_report','visit_daily_report','exec_monthly_report','report_alert','a_doctor_unvisited','sales_opportunity','app_errors','backup_stale','focus_overdue','focus_list')
    AND task_id IS NULL AND plan_id IS NULL AND calendar_event_id IS NULL AND notification_date IS NOT NULL;
