-- The owner's alerts (lib/owner-alerts): A doctors not visited, sales opportunities, a doctor on a competitor, and the
-- customers who stopped ordering (report_alert, now one digest a day).
-- alert_log remembers what each alert last said about a subject, so a daily digest repeats an item only when its state
-- changed or its re-alert interval passed, and the competitor alert fires once per doctor and competitor.
SET LOCAL lock_timeout = '15s';

CREATE TABLE IF NOT EXISTS alert_log (
  kind text NOT NULL,
  -- what the alert is about: a doctor id, or a Daftra client id for report_alert
  subject text NOT NULL,
  -- why, when one subject can be alerted for several reasons (a product, a competitor); '' otherwise
  reason text NOT NULL DEFAULT '',
  -- the facts the alert reported (e.g. the last visit day); a different state is a change and alerts again at once
  state text NOT NULL DEFAULT '',
  alerted_on date NOT NULL,
  PRIMARY KEY (kind, subject, reason)
);

-- report_alert kept its once-per-30-days rule in task_notifications; carry each client's last alert over
INSERT INTO alert_log(kind, subject, reason, state, alerted_on)
SELECT 'report_alert', entity_id, '', '', max(notification_date) FROM task_notifications
WHERE kind='report_alert' AND entity_type='client' AND entity_id IS NOT NULL AND notification_date IS NOT NULL
GROUP BY entity_id
ON CONFLICT DO NOTHING;

-- report_alert becomes a daily kind: older days could hold up to three rows per person; keep the newest, take the day off the rest
UPDATE task_notifications n SET notification_date = NULL
WHERE n.kind='report_alert' AND n.notification_date IS NOT NULL AND EXISTS (
  SELECT 1 FROM task_notifications k WHERE k.kind='report_alert' AND k.user_id=n.user_id AND k.notification_date=n.notification_date
    AND (k.created_at, k.id) > (n.created_at, n.id));

DROP INDEX IF EXISTS task_notifications_daily_job_unique;
CREATE UNIQUE INDEX task_notifications_daily_job_unique
  ON task_notifications(user_id, kind, notification_date)
  WHERE kind IN ('morning_summary','smart_daily','sales_pace','report_week','report_month','report_drop','week_wrap','plan_remind','visit_weekly_report','visit_daily_report','exec_monthly_report','report_alert','a_doctor_unvisited','sales_opportunity')
    AND task_id IS NULL AND plan_id IS NULL AND calendar_event_id IS NULL AND notification_date IS NOT NULL;
