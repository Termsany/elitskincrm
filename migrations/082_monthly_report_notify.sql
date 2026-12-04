-- Monthly rep report notification (kind 'monthly_report', sent on the 1st): at most one per person per month.
-- notification_date holds the first day of the month it was sent in; /api/reports/monthly/notify inserts with ON CONFLICT DO NOTHING.
SET LOCAL lock_timeout = '15s';

-- keep the earliest row of each (user, month) if any duplicates exist
DELETE FROM task_notifications n
USING task_notifications k
WHERE n.kind = 'monthly_report' AND k.kind = 'monthly_report'
  AND n.task_id IS NULL AND n.plan_id IS NULL AND n.calendar_event_id IS NULL AND n.notification_date IS NOT NULL
  AND k.task_id IS NULL AND k.plan_id IS NULL AND k.calendar_event_id IS NULL
  AND k.user_id = n.user_id AND k.notification_date = n.notification_date
  AND (k.created_at, k.id) < (n.created_at, n.id);

CREATE UNIQUE INDEX IF NOT EXISTS task_notifications_monthly_report_unique
  ON task_notifications(user_id, kind, notification_date)
  WHERE kind = 'monthly_report' AND task_id IS NULL AND plan_id IS NULL AND calendar_event_id IS NULL AND notification_date IS NOT NULL;
