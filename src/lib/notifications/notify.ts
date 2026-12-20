import { query } from "@/lib/db";
import { DAILY_KINDS, type NotificationKind } from "@/lib/notifications/registry";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type NotifyDb = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };
const pool: NotifyDb = { query: (sql, params) => query(sql, params ?? []) };

/** Who gets it: user ids, or everyone active in a group ("admins": the owner's role; "staff": admins and the sales manager). */
export type Recipients = string | readonly string[] | { group: "admins" | "staff" | "reps" };
const GROUP_ROLES = { admins: ["admin"], staff: ["admin", "sales_manager"], reps: ["sales_rep"] } as const;

export type NotifyInput = {
  kind: NotificationKind;
  to: Recipients;
  message: string;
  url?: string | null;
  planId?: string | null; taskId?: string | null; orderItemId?: string | null; calendarEventId?: string | null;
  entity?: { type: string; id: string } | null;
  /** The notification's day (Riyadh date): the dedupe key of daily, task-reminder and calendar notifications. */
  day?: string | null;
  /** A daily kind or a task's overdue notice that already exists for the day/task is refreshed instead of skipped. */
  refresh?: boolean;
  /** Skip a recipient who still has an unread one of this kind for the same plan, task, order and entity. */
  once?: boolean;
  /** Never notify this user (the one who acted). */
  except?: string | null;
};

const COLS = "user_id, kind, message, action_url, plan_id, task_id, order_item_id, calendar_event_id, entity_type, entity_id, notification_date";

/** Must match task_notifications_daily_job_unique (migration 092) exactly, so PostgreSQL uses that index. */
const DAILY_CONFLICT = `ON CONFLICT (user_id, kind, notification_date)
  WHERE kind IN (${DAILY_KINDS.map(k => `'${k}'`).join(",")})
    AND task_id IS NULL AND plan_id IS NULL AND calendar_event_id IS NULL AND notification_date IS NOT NULL
  DO UPDATE SET message=EXCLUDED.message, action_url=EXCLUDED.action_url, entity_type=EXCLUDED.entity_type, entity_id=EXCLUDED.entity_id,
    is_read=false, read_at=NULL, resolved_at=NULL, status='open', snoozed_until=NULL, created_at=now(), pushed_at=NULL`;
/** One overdue notice per task and assignee (migration 077): later runs refresh its text and date; a read one stays read. */
const OVERDUE_CONFLICT = `ON CONFLICT (user_id, task_id) WHERE kind = 'overdue' AND task_id IS NOT NULL
  DO UPDATE SET message=EXCLUDED.message, notification_date=EXCLUDED.notification_date`;

/** The INSERT for one notify() call (exported for tests). */
export function notifySql(input: Pick<NotifyInput, "kind" | "to" | "refresh" | "once">) {
  const byGroup = typeof input.to === "object" && !Array.isArray(input.to);
  let conflict = "ON CONFLICT DO NOTHING";
  if (input.refresh) {
    if ((DAILY_KINDS as readonly string[]).includes(input.kind)) conflict = DAILY_CONFLICT;
    else if (input.kind === "overdue") conflict = OVERDUE_CONFLICT;
    else throw new Error(`notify: ${input.kind} cannot be refreshed`);
  }
  return `INSERT INTO task_notifications(${COLS})
SELECT u.id, $2, $3, $4, $5::uuid, $6::uuid, $7::uuid, $8::uuid, $9, $10, $11::date FROM users u
WHERE u.active AND ${byGroup ? "u.role::text = ANY($1::text[])" : "u.id = ANY($1::uuid[])"} AND ($12::uuid IS NULL OR u.id <> $12::uuid)
  AND NOT ($13::boolean AND EXISTS (SELECT 1 FROM task_notifications o WHERE o.user_id=u.id AND o.kind=$2 AND o.is_read=false
    AND o.plan_id IS NOT DISTINCT FROM $5::uuid AND o.task_id IS NOT DISTINCT FROM $6::uuid
    AND o.order_item_id IS NOT DISTINCT FROM $7::uuid AND o.entity_id IS NOT DISTINCT FROM $10))
${conflict}
RETURNING (xmax = 0) AS created`;
}

/**
 * The one way to create a notification: resolves the recipients (active users only), writes the rows and starts the
 * phone push. Pass the transaction's client as `db` to write inside it; the reminder worker then pushes within a minute.
 * Returns how many rows were written and how many of them are new.
 */
export async function notify(input: NotifyInput, db: NotifyDb = pool): Promise<{ written: number; created: number }> {
  const to = input.to;
  const who = typeof to === "string" ? [to] : Array.isArray(to) ? [...new Set(to as string[])] : [...GROUP_ROLES[(to as { group: keyof typeof GROUP_ROLES }).group]];
  if (!who.length) return { written: 0, created: 0 };
  const r = await db.query(notifySql(input), [who, input.kind, input.message, input.url ?? null, input.planId ?? null, input.taskId ?? null,
    input.orderItemId ?? null, input.calendarEventId ?? null, input.entity?.type ?? null, input.entity?.id ?? null, input.day ?? null,
    input.except ?? null, !!input.once]);
  const written = r.rows.length, created = r.rows.filter((x: { created: boolean }) => x.created).length;
  if (written && db === pool) kickPush();
  return { written, created };
}

let pending: ReturnType<typeof setTimeout> | null = null;
/** For callers that wrote inside their own transaction: call after COMMIT to push now rather than on the worker's next round. */
export function pushSoon() { kickPush(); }
/** Sends new notifications to phones right away (coalesced); the worker's minute round covers anything this misses. */
function kickPush() {
  if (pending || process.env.NODE_ENV === "test") return;
  pending = setTimeout(() => {
    pending = null;
    void import("@/lib/push").then(m => m.dispatchPending()).catch(e => console.error("push after notify", e));
  }, 300);
}
