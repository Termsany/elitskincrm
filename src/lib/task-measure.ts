import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { addDays } from "@/lib/fmt";
import { notify, pushSoon } from "@/lib/notifications/notify";
import { isDone, visitDay } from "@/lib/rep-metrics";
import { riyadhToday } from "@/lib/riyadh-day";
import { LATE_DAYS, measuredStatus, pace, share } from "@/lib/task-measure-core";

/** SQL: what rep `rep` has done for measured task `t`, counted from the done visits of its period. */
export const measuredCountSql = (rep: string, t = "t") => `(SELECT (CASE WHEN ${t}.metric IN ('doctors','new_doctors') THEN count(DISTINCT v.doctor_id) ELSE count(*) END)::int
  FROM visits v JOIN doctors md ON md.id=v.doctor_id
  WHERE v.sales_rep_id=${rep} AND ${isDone()} AND ${visitDay()} BETWEEN ${t}.metric_from AND ${t}.due_date
    AND (${t}.metric_class IS NULL OR upper(btrim(md.classification))=${t}.metric_class)
    AND (${t}.doctor_id IS NULL OR v.doctor_id=${t}.doctor_id)
    AND (${t}.metric<>'product' OR EXISTS (SELECT 1 FROM visit_presented_products pp WHERE pp.visit_id=v.id AND pp.product_id=${t}.metric_product_id))
    AND (${t}.metric<>'new_doctors' OR NOT EXISTS (SELECT 1 FROM visits o WHERE o.sales_rep_id=v.sales_rep_id AND o.doctor_id=v.doctor_id AND ${isDone("o")} AND ${visitDay("o")} < ${t}.metric_from)))`;

/** Live counts of these tasks: task id → assignee id → count. Ordinary tasks are left out. */
export async function measuredCounts(taskIds: string[]): Promise<Map<string, Record<string, number>>> {
  const out = new Map<string, Record<string, number>>();
  if (!taskIds.length) return out;
  const r = await query<{ task_id: string; user_id: string; n: number }>(`SELECT t.id::text task_id, ta.user_id::text user_id, ${measuredCountSql("ta.user_id")} n
    FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id WHERE t.id = ANY($1::uuid[]) AND t.metric IS NOT NULL`, [taskIds]);
  for (const x of r.rows) out.set(x.task_id, { ...out.get(x.task_id), [x.user_id]: x.n });
  return out;
}

type Row = { id: string; title: string; created_by: string; metric_target: number; metric_from: string; due: string; repeat_interval: string };

/** Brings one measured task's assignees, progress and state in line with the visits; tells its creator and the rep once a result is final. */
async function syncOne(c: PoolClient, id: string, today: string): Promise<boolean> {
  const t = (await c.query(`SELECT id::text, title, created_by::text, metric_target, metric_from::text, due_date::text due, repeat_interval FROM tasks t WHERE id=$1 AND metric IS NOT NULL AND NOT archived FOR UPDATE`, [id])).rows[0] as Row | undefined;
  if (!t) return false;
  const who = (await c.query(`SELECT ta.user_id::text user_id, ta.status::text status, u.name, u.active, ${measuredCountSql("ta.user_id")} n
    FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id JOIN users u ON u.id=ta.user_id WHERE t.id=$1`, [id])).rows as Array<{ user_id: string; status: string; name: string; active: boolean; n: number }>;
  let changed = false;
  for (const a of who) {
    const next = measuredStatus({ target: t.metric_target, due: t.due }, a.n, today);
    const done = next === "completed" || next === "failed", note = next === "failed" ? `انتهت المدة: ${a.n} من ${t.metric_target}` : "";
    const u = await c.query(`UPDATE task_assignees SET status=$3::task_status, failure_note=$4, completed_at=CASE WHEN $5 THEN now() END, updated_at=now()
      WHERE task_id=$1 AND user_id=$2 AND (status<>$3::task_status OR failure_note<>$4)`, [id, a.user_id, next, note, done]);
    if (!u.rowCount) continue;
    changed = true;
    if (next === a.status || !done) continue;
    const got = `${a.n} من ${t.metric_target}`;
    await notify({ kind: next, to: t.created_by, except: a.user_id, taskId: id, message: next === "completed" ? `حقق ${a.name} هدف المهمة: ${t.title} (${got})` : `انتهت مدة المهمة: ${t.title} — ${a.name} ${got}` }, c);
    await notify({ kind: next, to: a.user_id, taskId: id, message: next === "completed" ? `حققت هدف المهمة: ${t.title} (${got})` : `انتهت مدة المهمة: ${t.title} — سجّلت ${got}` }, c);
  }
  // the mean of the assignees' shares; the task is over once every one of them is
  const pct = who.length ? Math.floor(who.reduce((s, a) => s + share(a.n, t.metric_target), 0) / who.length) : 0;
  const all = who.map(a => measuredStatus({ target: t.metric_target, due: t.due }, a.n, today));
  const state = !all.length ? "pending" : all.every(s => s === "completed") ? "completed" : all.every(s => s === "completed" || s === "failed") ? "failed" : all.some(s => s !== "pending") ? "in_progress" : "pending";
  const u = await c.query(`UPDATE tasks SET progress=$2, status=$3::task_status, completed_at=CASE WHEN $3::task_status='completed' THEN COALESCE(completed_at, now()) END, updated_at=now() WHERE id=$1 AND (progress<>$2 OR status<>$3::task_status)`, [id, pct, state]);
  // a repeating goal starts its next period the day after this one ends, whatever the result
  const next = who.filter(a => a.active).map(a => a.user_id);
  if (today > t.due && t.repeat_interval !== "none" && next.length) {
    const from = addDays(t.due, 1);
    const n = await c.query(`INSERT INTO tasks(title, description, assigned_to, created_by, priority, due_date, doctor_id, repeat_interval, recurrence_parent_id, metric, metric_target, metric_from, metric_class, metric_product_id)
      SELECT title, description, $2, created_by, priority, CASE repeat_interval WHEN 'weekly' THEN $3::date + 6 ELSE ($3::date + interval '1 month')::date - 1 END,
        doctor_id, repeat_interval, id, metric, metric_target, $3::date, metric_class, metric_product_id FROM tasks WHERE id=$1
      ON CONFLICT (recurrence_parent_id) WHERE recurrence_parent_id IS NOT NULL DO NOTHING RETURNING id::text id`, [id, next[0], from]);
    // only the newest period repeats: deleting or archiving it is how the owner stops the series
    await c.query(`UPDATE tasks SET repeat_interval='none' WHERE id=$1`, [id]);
    if (n.rows[0]) {
      await c.query(`INSERT INTO task_assignees(task_id, user_id) SELECT $1, unnest($2::uuid[])`, [n.rows[0].id, next]);
      await notify({ kind: "assigned", to: next, taskId: n.rows[0].id, message: `بدأت مدة جديدة للمهمة: ${t.title}` }, c);
      changed = true;
    }
  }
  return changed || Boolean(u.rowCount);
}

/**
 * Recounts the measured tasks (all, one rep's, or one task). Called when a visit is saved, edited or deleted and every morning.
 * A result can still change for LATE_DAYS after the due date, for visits recorded offline and sent later; then it is final.
 */
export async function syncMeasuredTasks(only: { repId?: string; taskId?: string } = {}, today = riyadhToday()): Promise<number> {
  const due = await query<{ id: string }>(`SELECT t.id::text id FROM tasks t WHERE t.metric IS NOT NULL AND NOT t.archived AND t.metric_from <= $1::date
      AND (t.due_date >= $1::date - ${LATE_DAYS} OR t.status::text IN ('pending','in_progress'))
      AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id=t.id AND a.user_id=$2)) AND ($3::uuid IS NULL OR t.id=$3) ORDER BY t.due_date, t.id`,
    [today, only.repId ?? null, only.taskId ?? null]);
  let changed = 0;
  for (const { id } of due.rows) if (await transaction(c => syncOne(c, id, today))) changed++;
  if (changed) pushSoon();
  return changed;
}
/** After a visit changed: never holds up or fails the visit itself. */
export function measureAfterVisit(repId: string) { return syncMeasuredTasks({ repId }).catch(e => { console.error("measured tasks", e); return 0; }); }

/** Every Sunday: one reminder to each rep whose open goal is behind its pace. */
export async function remindBehind(today = riyadhToday()): Promise<number> {
  if (new Date(`${today}T00:00:00Z`).getUTCDay() !== 0) return 0;
  const r = await query<{ id: string; title: string; user_id: string; target: number; from: string; due: string; n: number }>(`SELECT t.id::text id, t.title, ta.user_id::text user_id, t.metric_target target, t.metric_from::text "from", t.due_date::text due, ${measuredCountSql("ta.user_id")} n
    FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id WHERE t.metric IS NOT NULL AND NOT t.archived AND ta.status::text IN ('pending','in_progress') AND $1::date BETWEEN t.metric_from AND t.due_date`, [today]);
  let sent = 0;
  for (const x of r.rows) if (pace(x, x.n, today) === "behind")
    sent += (await notify({ kind: "goal_behind", to: x.user_id, taskId: x.id, day: today, once: true, message: `${x.title}: ${x.n} من ${x.target}، والموعد ${x.due.slice(8)}/${x.due.slice(5, 7)}` })).created;
  return sent;
}

/** The reps among `reps` who do not work with the product, by name. */
export async function repsWithoutProduct(reps: string[], productId: string): Promise<string[]> {
  return (await query<{ name: string }>(`SELECT u.name FROM users u WHERE u.id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM products p WHERE p.id=$2 AND (p.rep_id=u.id OR p.shared_rep_id=u.id)) ORDER BY u.name`, [reps, productId])).rows.map(r => r.name);
}
