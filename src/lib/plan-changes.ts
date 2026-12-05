import { query } from "@/lib/db";
import { applyRequestOps, diffCounts, diffPlanItems, diffSummaryText, type PlanItemLike } from "@/lib/plan-diff";
import { isClosedDay } from "@/lib/plan-week-core";
import { UUID_RE as UUID } from "@/lib/fmt";

type Who = { id: string; role: string; name: string };
export type Q = { query: (sql: string, vals?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };

export async function planItemsNow(db: Q, planId: string): Promise<PlanItemLike[]> {
  const r = await db.query(`SELECT pi.id, pi.doctor_id::text doctor_id, pi.planned_date::text planned_date, pi.product_id::text product_id, pi.priority::text priority, COALESCE(pi.note,'') note,
      d.name doctor_name, d.clinic_name, d.city, pr.name product_name
    FROM plan_items pi JOIN doctors d ON d.id=pi.doctor_id LEFT JOIN products pr ON pr.id=pi.product_id WHERE pi.plan_id=$1 ORDER BY pi.planned_date, pi.sort_order`, [planId]);
  return r.rows as PlanItemLike[];
}

async function enrich(items: PlanItemLike[]) {
  const dIds = [...new Set(items.map(x => x.doctor_id).filter(x => UUID.test(x)))];
  const pIds = [...new Set(items.map(x => String(x.product_id || "")).filter(x => UUID.test(x)))];
  const ds = dIds.length ? (await query(`SELECT id::text id, name, clinic_name, city FROM doctors WHERE id = ANY($1::uuid[])`, [dIds])).rows as Array<Record<string, string>> : [];
  const ps = pIds.length ? (await query(`SELECT id::text id, name FROM products WHERE id = ANY($1::uuid[])`, [pIds])).rows as Array<Record<string, string>> : [];
  const dm = new Map(ds.map(d => [d.id, d])), pm = new Map(ps.map(p => [p.id, p.name]));
  return items.map(x => ({ ...x, doctor_name: dm.get(x.doctor_id)?.name || x.doctor_name || "", clinic_name: dm.get(x.doctor_id)?.clinic_name || x.clinic_name || "", city: dm.get(x.doctor_id)?.city || x.city || "", product_name: x.product_id ? pm.get(String(x.product_id)) || x.product_name || "" : "" }));
}

/** Notify every active admin/manager about a plan, linked to it. `once`: skip admins who still have an unread one of this kind for the plan. */
export async function notifyAdmins(planId: string, kind: string, message: string, once = false) {
  await query(`INSERT INTO task_notifications(user_id,task_id,plan_id,kind,message,action_url)
    SELECT u.id, NULL, $1, $2, $3, $4 FROM users u WHERE u.role IN ('admin','sales_manager') AND u.active
      AND NOT ($5::boolean AND EXISTS (SELECT 1 FROM task_notifications n WHERE n.user_id=u.id AND n.plan_id=$1 AND n.kind=$2 AND n.is_read=false))`,
    [planId, kind, message, `/plans?planId=${planId}`, once]);
}

/** Friday/Saturday are closed unless the rep opened that day. */
export const CLOSED_DAY_ERROR = "هذا اليوم عطلة — افتحه أولًا من خطتك ثم أضف الزيارات إليه";
/** The dates among `dates` that are closed for this rep (Fri/Sat not opened). */
export async function closedDates(db: Q, userId: string, dates: string[]): Promise<string[]> {
  const weekend = [...new Set(dates.map(d => d.slice(0, 10)))].filter(isClosedDay);
  if (!weekend.length) return [];
  const open = new Set((await db.query(`SELECT day::text d FROM plan_open_days WHERE user_id=$1 AND day = ANY($2::date[])`, [userId, weekend])).rows.map(r => String(r.d)));
  return weekend.filter(d => !open.has(d));
}
/** The Fri/Sat days the rep opened between two dates. */
export async function openedDays(userId: string, from: string, to: string): Promise<string[]> {
  return (await query<{ d: string }>(`SELECT day::text d FROM plan_open_days WHERE user_id=$1 AND day BETWEEN $2::date AND $3::date ORDER BY day`, [userId, from, to])).rows.map(r => r.d);
}

function opsCounts(ops: Array<Record<string, unknown>>) {
  const rep = ops.find(o => o.op === "replace");
  if (rep?.summary) return rep.summary as { added: number; removed: number; moved: number; changed: number };
  return { added: ops.filter(o => o.op === "add").length, removed: ops.filter(o => o.op === "remove").length, moved: ops.filter(o => o.op === "move").length, changed: 0 };
}

/** One line describing a change request, for notifications and the review lists. */
export function requestWhat(ops: Array<Record<string, unknown>>) {
  if (ops.some(o => o.op === "replace")) return `تعديل الخطة (${diffSummaryText(opsCounts(ops))})`;
  return ops.map(o => o.op === "move" ? `نقل ${o.doctor_name} من ${o.from} إلى ${o.to}` : o.op === "add" ? `إضافة ${o.doctor_name} يوم ${o.to}`
    : o.op === "remove" ? `حذف ${o.doctor_name || "زيارة"}${o.date ? ` (${o.date})` : ""}` : "").filter(Boolean).join("، ");
}

/** Inside the agenda transaction, when a request for the plan is already pending: fold the new op into it. */
export async function mergeIntoPending(planId: string, op: Record<string, unknown>, original: Record<string, unknown> | null, note: string, db: Q): Promise<boolean> {
  // lock the pending request so two quick edits cannot overwrite each other
  const ex = (await db.query(`SELECT id, proposed_items, original_items FROM plan_edit_requests WHERE plan_id=$1 AND status='pending' ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [planId])).rows[0] as { id: string; proposed_items: Array<Record<string, unknown>>; original_items: Array<Record<string, unknown>> } | undefined;
  if (!ex) return false;
  const rep = ex.proposed_items.find(o => o.op === "replace");
  let ops: Array<Record<string, unknown>>;
  if (rep) {
    const items = [...(rep.items as PlanItemLike[])];
    if (op.op === "move") { const i = items.findIndex(x => x.item_id === op.item_id || (x.doctor_id === op.doctor_id && x.planned_date === op.from)); if (i >= 0) items[i] = { ...items[i], planned_date: String(op.to) }; }
    if (op.op === "remove") { const i = items.findIndex(x => x.item_id === op.item_id || (x.doctor_id === op.doctor_id && x.planned_date === op.date)); if (i >= 0) items.splice(i, 1); }
    if (op.op === "add") items.push({ doctor_id: String(op.doctor_id), doctor_name: String(op.doctor_name || ""), planned_date: String(op.to), product_id: (op.product_id as string) || null, priority: "medium", note: String(op.note || "") });
    const cur = await planItemsNow(db, planId);
    const c = diffCounts(diffPlanItems(cur, items));
    ops = [{ op: "replace", items, summary: { added: c.added, removed: c.removed, moved: c.moved, changed: c.changed } }];
  } else ops = [...ex.proposed_items, op];
  await db.query(`UPDATE plan_edit_requests SET proposed_items=$2, original_items=$3, note=CASE WHEN $4<>'' AND position($4 in note)=0 THEN note||' · '||$4 ELSE note END, created_at=now() WHERE id=$1`,
    [ex.id, JSON.stringify(ops), JSON.stringify(original ? [...ex.original_items, original] : ex.original_items), note]);
  return true;
}

/** Inside the approval transaction: turn the plan into the proposed version, keeping row ids of visits that stayed. */
export async function applyReplace(db: Q, planId: string, items: PlanItemLike[]) {
  const cur = (await db.query(`SELECT id, doctor_id::text doctor_id, planned_date::text planned_date, product_id::text product_id, priority::text priority, COALESCE(note,'') note FROM plan_items WHERE plan_id=$1`, [planId])).rows as PlanItemLike[];
  const d = diffPlanItems(cur, items);
  for (const p of [...d.moved, ...d.changed]) await db.query(`UPDATE plan_items SET planned_date=$2, product_id=$3, priority=$4, note=$5 WHERE id=$1`, [p.from.id, p.to.planned_date, p.to.product_id || null, p.to.priority || "medium", p.to.note || ""]);
  for (const r of d.removed) await db.query(`DELETE FROM plan_items WHERE id=$1`, [r.id]);
  for (const a of d.added) await db.query(`INSERT INTO plan_items(plan_id, doctor_id, planned_date, product_id, note, priority, sort_order) VALUES($1,$2,$3,$4,$5,$6,0)`, [planId, a.doctor_id, a.planned_date, a.product_id || null, a.note || "", a.priority || "medium"]);
  await db.query(`UPDATE plan_items pi SET sort_order=s.rn FROM (SELECT id, (row_number() OVER (ORDER BY planned_date, sort_order, id))::int-1 rn FROM plan_items WHERE plan_id=$1) s WHERE s.id=pi.id`, [planId]);
  return diffCounts(d);
}

/** Pending request (as a visual diff against the live plan) + decision history, for the plan detail view. */
export async function planRequests(planId: string, current: PlanItemLike[]) {
  const rows = (await query(`SELECT r.id, r.status, r.note, r.admin_note, r.created_at, r.reviewed_at, r.proposed_items, u.name requested_by_name, rv.name reviewed_by_name
    FROM plan_edit_requests r JOIN users u ON u.id=r.requested_by LEFT JOIN users rv ON rv.id=r.reviewed_by WHERE r.plan_id=$1 ORDER BY r.created_at DESC LIMIT 15`, [planId])).rows as Array<Record<string, any>>;
  const pending = rows.find(r => r.status === "pending");
  let request = null;
  if (pending) {
    const proposed = await enrich(applyRequestOps(current, pending.proposed_items));
    const diff = diffPlanItems(current, proposed);
    request = { id: pending.id, note: pending.note, created_at: pending.created_at, requested_by_name: pending.requested_by_name, proposed, diff, counts: diffCounts(diff) };
  }
  const history = rows.filter(r => r.status !== "pending").map(r => ({ id: r.id, status: r.status, note: r.note, admin_note: r.admin_note, created_at: r.created_at, reviewed_at: r.reviewed_at, requested_by_name: r.requested_by_name, reviewed_by_name: r.reviewed_by_name, summary: diffSummaryText(opsCounts(r.proposed_items || [])) }));
  return { request, history };
}

export async function cancelRequest(u: Who, id: string) {
  const r = await query(`UPDATE plan_edit_requests SET status='cancelled', reviewed_at=now(), admin_note='سحبه المندوب' WHERE id=$1 AND requested_by=$2 AND status='pending' RETURNING plan_id`, [id, u.id]);
  if (!r.rowCount) return { status: 404, error: "الطلب غير موجود أو اتُّخذ فيه قرار" };
  return { status: 200, ok: true };
}
