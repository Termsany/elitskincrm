import { query } from "@/lib/db";

/** Notification kinds that a daily job sends at most once per person per day (unique index from migration 077). */
export const DAILY_KINDS = ["morning_summary", "smart_daily", "sales_pace", "report_week", "report_month", "report_drop", "week_wrap", "plan_remind", "visit_weekly_report"] as const;
export type DailyKind = typeof DAILY_KINDS[number];

/** Must match the predicate of task_notifications_daily_job_unique exactly, so PostgreSQL picks that index. */
const CONFLICT = `ON CONFLICT (user_id, kind, notification_date)
  WHERE kind IN (${DAILY_KINDS.map(k => `'${k}'`).join(",")})
    AND task_id IS NULL AND plan_id IS NULL AND calendar_event_id IS NULL AND notification_date IS NOT NULL`;

/**
 * One notification of `kind` for `userId` on `day`. A second call the same day does nothing (returns 0);
 * with `force` it refreshes the existing one (new text, unread again) instead of adding a copy.
 */
export async function putDaily(userId: string, kind: DailyKind, message: string, url: string, day: string,
  opts: { force?: boolean; entityType?: string; entityId?: string } = {}): Promise<number> {
  const action = opts.force
    ? `DO UPDATE SET message=EXCLUDED.message, action_url=EXCLUDED.action_url, entity_type=EXCLUDED.entity_type, entity_id=EXCLUDED.entity_id,
        is_read=false, read_at=NULL, status='open', snoozed_until=NULL, created_at=now(), pushed_at=NULL`
    : "DO NOTHING";
  const r = await query(`INSERT INTO task_notifications(user_id,task_id,kind,message,action_url,notification_date,entity_type,entity_id)
    VALUES($1,NULL,$2,$3,$4,$5::date,$6,$7) ${CONFLICT} ${action} RETURNING id`, [userId, kind, message, url, day, opts.entityType ?? null, opts.entityId ?? null]);
  return r.rowCount ?? 0;
}
