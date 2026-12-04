-- Daily jobs (morning summary, smart daily, pace nudge, reports, week wrap, plan reminder, weekly visit report) send at most
-- one notification of a kind per person per day. Until now they checked with SELECT then INSERT, so two runs at the same
-- time could both send. A unique index makes the database enforce it; the jobs use ON CONFLICT.
-- Task overdue reminders: one per task per assignee, refreshed in place instead of a new row every day.
SET LOCAL lock_timeout = '15s';

-- 1) daily job notifications: keep the earliest row of each (user, kind, day), drop the rest
DELETE FROM task_notifications n
USING task_notifications k
WHERE n.kind IN ('morning_summary','smart_daily','sales_pace','report_week','report_month','report_drop','week_wrap','plan_remind','visit_weekly_report')
  AND n.task_id IS NULL AND n.plan_id IS NULL AND n.calendar_event_id IS NULL AND n.notification_date IS NOT NULL
  AND k.kind = n.kind AND k.user_id = n.user_id AND k.notification_date = n.notification_date
  AND k.task_id IS NULL AND k.plan_id IS NULL AND k.calendar_event_id IS NULL
  AND (k.created_at, k.id) < (n.created_at, n.id);

CREATE UNIQUE INDEX IF NOT EXISTS task_notifications_daily_job_unique
  ON task_notifications(user_id, kind, notification_date)
  WHERE kind IN ('morning_summary','smart_daily','sales_pace','report_week','report_month','report_drop','week_wrap','plan_remind','visit_weekly_report')
    AND task_id IS NULL AND plan_id IS NULL AND calendar_event_id IS NULL AND notification_date IS NOT NULL;

-- 2) task overdue reminders: keep the newest row per (user, task), drop the older daily copies
DELETE FROM task_notifications n
USING task_notifications k
WHERE n.kind = 'overdue' AND n.task_id IS NOT NULL
  AND k.kind = 'overdue' AND k.task_id = n.task_id AND k.user_id = n.user_id
  AND (k.created_at, k.id) > (n.created_at, n.id);

CREATE UNIQUE INDEX IF NOT EXISTS task_notifications_task_overdue_unique
  ON task_notifications(user_id, task_id)
  WHERE kind = 'overdue' AND task_id IS NOT NULL;
