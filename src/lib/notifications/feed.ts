import { query } from "@/lib/db";
import type { SessionUser } from "@/lib/session";
import { alertCount, staleDoctors } from "@/lib/my-alerts";
import { dueFollowupDoctorsSql } from "@/lib/followups";
import { countedPlan, isDone, visitDay } from "@/lib/rep-metrics";
import { HR_KINDS } from "@/lib/admin-pending";
import { ACTION_CARDS, ACTION_CENTER_SQL, actionCenterValues, type ActionKind } from "@/lib/admin-action-center";
import { ACTION_KINDS, kindDef, notificationHref, notificationText, type LiveKey } from "@/lib/notifications/registry";

/** A "needs you" card counted live from the data: it disappears by itself once the work is done. */
export type LiveItem = { key: LiveKey; icon: string; text: string; href: string; count: number; tone: "red" | "amber" | "teal" };
/** One notification as the bell shows it. */
export type FeedRow = { id: string; kind: string; title: string; icon: string; message: string; href: string; at: string; read: boolean };
export type LiveCard = LiveItem & { rows: FeedRow[] };
export type Feed = { live: LiveCard[]; action: FeedRow[]; updates: FeedRow[]; counts: { action: number; updates: number }; badge: number };

const TODAY = "(now() AT TIME ZONE 'Asia/Riyadh')::date";
const one = async (sql: string, vals: unknown[]) => (await query<{ n: number }>(sql, vals).catch(() => ({ rows: [{ n: 0 }] }))).rows[0]?.n ?? 0;
const ADMIN_ICONS: Record<ActionKind, string> = { pendingPlans: "plans", pendingDoctorRequests: "doctors", activeServiceRequests: "requests", overdueTasks: "tasks", overdueFollowups: "repeat" };

/** The live cards for this user. The sales manager never sees rep expenses, password resets or HR requests. */
export async function liveItems(u: Pick<SessionUser, "id" | "role" | "manager">): Promise<LiveItem[]> {
  const items: LiveItem[] = [];
  if (u.role === "admin") {
    const snap = (await query<{ counts: Record<ActionKind, number> }>(ACTION_CENTER_SQL, actionCenterValues(u.manager ? HR_KINDS : [])).catch(() => ({ rows: [] }))).rows[0];
    for (const c of ACTION_CARDS) {
      const n = snap?.counts?.[c.key] ?? 0;
      if (n) items.push({ key: c.key, icon: ADMIN_ICONS[c.key], text: c.label, href: c.href, count: n, tone: c.key === "pendingPlans" || c.key === "overdueTasks" ? "red" : "amber" });
    }
    if (!u.manager) {
      const exp = await one("SELECT count(*)::int n FROM expenses WHERE status='pending'", []);
      if (exp) items.push({ key: "pendingExpenses", icon: "wallet", text: "مصروفات بانتظار اعتمادك", href: "/expenses?tab=review", count: exp, tone: "amber" });
      const pw = await one("SELECT count(*)::int n FROM password_reset_requests WHERE handled_at IS NULL AND requested_at > now() - interval '7 days'", []);
      if (pw) items.push({ key: "passwordResets", icon: "account", text: "طلبات إعادة تعيين كلمة المرور", href: "/admin/reps", count: pw, tone: "red" });
    }
  } else {
    const late = alertCount(await staleDoctors(u.id).catch(() => []));
    if (late) items.push({ key: "late", icon: "clock", text: late === 1 ? "طبيب تجاوز موعد زيارته وليس في خطتك" : "أطباء تجاوزوا موعد زيارتهم وليسوا في خطتك", href: "/doctors?tag=late", count: late, tone: "red" });
    const fu = await one(dueFollowupDoctorsSql("$1", TODAY), [u.id]);
    if (fu) items.push({ key: "followups", icon: "repeat", text: fu === 1 ? "طبيب لديه متابعة موعدها اليوم أو فات" : "أطباء لديهم متابعة موعدها اليوم أو فات", href: "/doctors?tag=followup", count: fu, tone: "amber" });
    const plan = await one(`SELECT count(DISTINCT pi.doctor_id)::int n FROM plan_items pi JOIN plans p ON p.id=pi.plan_id
        WHERE p.user_id=$1 AND ${countedPlan()} AND pi.planned_date=${TODAY}
          AND NOT EXISTS (SELECT 1 FROM visits v WHERE v.sales_rep_id=$1 AND v.doctor_id=pi.doctor_id AND ${isDone()} AND ${visitDay()}=${TODAY})`, [u.id]);
    if (plan) items.push({ key: "todayPlan", icon: "calendar", text: "زيارات متبقية في خطة اليوم", href: "/", count: plan, tone: "teal" });
  }
  return items;
}

/**
 * Marks as read what no longer needs the reader, each rule bound to its own kinds: the plan / expense / request /
 * signature / order / task was decided or done, or an update is two weeks old. A decision sent to the rep (order
 * approved or rejected, task progress) is never resolved here: he has to see it.
 */
export const AUTO_RESOLVE_SQL = `UPDATE task_notifications n SET is_read=true, read_at=COALESCE(read_at, now()), resolved_at=COALESCE(resolved_at, now())
WHERE n.user_id=$1 AND n.is_read=false AND (
  (n.kind IN ('plan_pending','plan_updated') AND EXISTS (SELECT 1 FROM plans p WHERE p.id=n.plan_id AND p.status::text<>'pending'))
  OR (n.kind='plan_needs_revision' AND EXISTS (SELECT 1 FROM plans p WHERE p.id=n.plan_id AND p.status::text<>'needs_revision'))
  OR (n.kind='plan_rejected' AND EXISTS (SELECT 1 FROM plans p WHERE p.id=n.plan_id AND p.status::text<>'rejected'))
  OR (n.kind='plan_draft' AND EXISTS (SELECT 1 FROM plans p WHERE p.id=n.plan_id AND p.status::text<>'draft'))
  OR (n.kind='plan_change_request' AND n.plan_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM plan_edit_requests r WHERE r.plan_id=n.plan_id AND r.status='pending'))
  OR (n.kind='expense_pending' AND EXISTS (SELECT 1 FROM expenses e WHERE e.id::text=n.entity_id AND e.status<>'pending'))
  OR (n.kind IN ('service_request_created','service_request_comment') AND n.entity_type='service_request' AND EXISTS (SELECT 1 FROM service_requests r WHERE r.id::text=n.entity_id AND r.status NOT IN ('pending','reopened','in_progress','needs_info','deferred')))
  OR (n.kind='custody_issued' AND (EXISTS (SELECT 1 FROM custody_moves m WHERE m.id::text=n.entity_id AND m.acknowledged_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM custody_assets a WHERE a.id::text=n.entity_id AND a.acknowledged_at IS NOT NULL)))
  OR (n.kind='coaching_shared' AND EXISTS (SELECT 1 FROM coaching_rides c WHERE c.id::text=n.entity_id AND c.acknowledged_at IS NOT NULL))
  OR (n.kind='sign_request' AND EXISTS (SELECT 1 FROM sign_requests s WHERE s.id::text=n.entity_id AND s.status<>'pending'))
  OR (n.kind='order_pending' AND EXISTS (SELECT 1 FROM visit_items vi WHERE vi.id=n.order_item_id AND vi.approval_status::text<>'pending'))
  OR (n.kind='collaboration_request' AND EXISTS (SELECT 1 FROM collaboration_requests c WHERE c.id::text=n.entity_id AND c.status<>'pending'))
  OR (n.kind='password_reset_request' AND NOT EXISTS (SELECT 1 FROM password_reset_requests r WHERE r.handled_at IS NULL AND r.requested_at > now() - interval '7 days'))
  OR (n.kind='daftra_sync_failed' AND EXISTS (SELECT 1 FROM daftra_sync s WHERE s.id=1 AND s.last_ok_at > n.created_at))
  OR (n.kind IN ('assigned','reminder','overdue') AND EXISTS (SELECT 1 FROM tasks t WHERE t.id=n.task_id AND (t.archived OR t.status::text NOT IN ('pending','in_progress'))))
  OR (n.kind IN ('morning_summary','smart_daily','plan_remind') AND n.created_at < now() - interval '20 hours')
  OR (n.kind <> ALL($2::text[]) AND n.created_at < now() - interval '14 days')
)`;
export async function autoResolve(userId: string) {
  await query(AUTO_RESOLVE_SQL, [userId, ACTION_KINDS]).catch(e => console.error("notifications auto-resolve", e));
}

/** The bell lists unread notifications and everything of the last 30 days; snoozed ones come back when their time comes. */
export const FEED_SQL = `SELECT n.id, n.kind, n.message, n.is_read, COALESCE(n.snoozed_until, n.created_at) AS at, n.action_url, n.plan_id, n.task_id, n.entity_id
FROM task_notifications n
WHERE n.user_id=$1 AND (n.snoozed_until IS NULL OR n.snoozed_until <= now()) AND (n.is_read=false OR n.created_at > now() - interval '30 days')
ORDER BY at DESC, n.id LIMIT 300`;

/** «تعليم الكل كمقروء»: updates only — never a row that still needs the reader, and never a snoozed one. */
export const MARK_ALL_SQL = `UPDATE task_notifications SET is_read=true, read_at=COALESCE(read_at, now())
WHERE user_id=$1 AND is_read=false AND kind <> ALL($2::text[]) AND (snoozed_until IS NULL OR snoozed_until <= now())`;

type Raw = { id: string; kind: string; message: string; is_read: boolean; at: string | Date; action_url: string | null; plan_id: string | null; task_id: string | null; entity_id: string | null };

/**
 * Pure: sorts rows into the two tabs. An unread row of a kind that a live card stands for is shown under that card and
 * not counted again. Badge = what is new since the bell was last opened: new rows that need the reader + growth of the live cards.
 */
export function buildFeed(raw: Raw[], live: LiveItem[], role: string, seen: { at: string | null; live: Record<string, number> } = { at: null, live: {} }): Feed {
  const cards: LiveCard[] = live.map(x => ({ ...x, rows: [] }));
  const byKey = new Map(cards.map(c => [c.key, c]));
  const action: FeedRow[] = [], updates: FeedRow[] = [];
  const seenAt = seen.at ? Date.parse(seen.at) : 0;
  let fresh = 0;
  for (const r of raw) {
    const def = kindDef(r.kind);
    const { title, body } = notificationText(r.kind, r.message);
    const row: FeedRow = { id: r.id, kind: r.kind, title, icon: def.icon, message: body, href: notificationHref(r, role),
      at: new Date(r.at).toISOString(), read: r.is_read };
    if (r.is_read || def.group !== "action") { updates.push(row); continue; }
    const card = def.live ? byKey.get(def.live) : undefined;
    if (card) { card.rows.push(row); continue; }
    action.push(row);
    if (Date.parse(row.at) > seenAt) fresh++;
  }
  const growth = live.reduce((s, x) => s + Math.max(0, x.count - (seen.live[x.key] ?? 0)), 0);
  return {
    live: cards, action, updates,
    counts: { action: live.reduce((s, x) => s + x.count, 0) + action.length, updates: updates.filter(x => !x.read).length },
    badge: fresh + growth,
  };
}

export async function bellFeed(u: Pick<SessionUser, "id" | "role" | "manager">): Promise<Feed> {
  await autoResolve(u.id);
  const [rows, live, seen] = await Promise.all([
    query<Raw>(FEED_SQL, [u.id]),
    liveItems(u),
    query<{ at: string | null; live: Record<string, number> | null }>("SELECT bell_seen_at at, bell_seen_live live FROM users WHERE id=$1", [u.id]),
  ]);
  const s = seen.rows[0];
  return buildFeed(rows.rows, live, u.role, { at: s?.at ? new Date(s.at).toISOString() : null, live: s?.live ?? {} });
}

/** The bell was opened: everything in it now counts as seen (not read), so the badge goes back to zero. */
export async function markSeen(u: Pick<SessionUser, "id" | "role" | "manager">) {
  const live = Object.fromEntries((await liveItems(u)).map(x => [x.key, x.count]));
  await query("UPDATE users SET bell_seen_at=now(), bell_seen_live=$2 WHERE id=$1", [u.id, JSON.stringify(live)]);
}

export async function markAllRead(userId: string) {
  return (await query(MARK_ALL_SQL, [userId, ACTION_KINDS])).rowCount ?? 0;
}
