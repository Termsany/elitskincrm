import { query, pool } from "@/lib/db";
import type { Q } from "@/lib/plan-changes";
import { applyReplace, CLOSED_DAY_ERROR, closedDates, mergeIntoPending, requestWhat } from "@/lib/plan-changes";
import { notify } from "@/lib/notifications/notify";
import { addDays, weekStartOf } from "@/lib/plan-week-core";
import { UUID_RE } from "@/lib/fmt";

export { UUID_RE };
export const DAY_RE = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
import { riyadhToday } from "@/lib/riyadh-day";
import { followupClosedSql } from "@/lib/followups-sql";
import { isDone, visitDay } from "@/lib/rep-metrics";
export { riyadhToday };
type Who = { id: string; role: string; name: string };

/** Everything that happens in a rep's (or the team's) days: plan, done visits, events, follow-ups, tasks. */
export async function agenda(u: Who, from: string, to: string, repId: string | null) {
  const owner = u.role === "admin" ? repId : u.id;
  const ownerSql = (col: string, vals: unknown[]) => { if (!owner) return ""; vals.push(owner); return ` AND ${col}=$${vals.length}`; };

  const v1: unknown[] = [from, to];
  const plan = await query(`SELECT pi.id, pi.planned_date::text AS date, pi.priority, COALESCE(pi.note,'') note, p.id plan_id, p.status::text plan_status,
      p.period::text period, p.period_start::text period_start, p.period_end::text period_end, p.user_id rep_id, u.name rep_name,
      d.id doctor_id, d.name doctor_name, d.clinic_name, d.city, d.classification, d.phone, pr.id product_id, pr.name product_name,
      -- done as in rep-metrics.itemDone: a done visit to the doctor in the item's Sun–Sat week (the same day first)
      (SELECT v.id FROM visits v WHERE v.doctor_id=pi.doctor_id AND v.sales_rep_id=p.user_id AND ${isDone()}
        AND ${visitDay()} BETWEEN pi.planned_date - extract(dow FROM pi.planned_date)::int AND pi.planned_date - extract(dow FROM pi.planned_date)::int + 6
        ORDER BY (${visitDay()} = pi.planned_date) DESC, v.visited_at LIMIT 1) visit_id,
      EXISTS(SELECT 1 FROM plan_edit_requests r WHERE r.plan_id=p.id AND r.status='pending' AND (r.proposed_items @> jsonb_build_array(jsonb_build_object('item_id', pi.id::text)) OR r.proposed_items @> '[{"op":"replace"}]'::jsonb)) change_pending
    FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN users u ON u.id=p.user_id JOIN doctors d ON d.id=pi.doctor_id LEFT JOIN products pr ON pr.id=pi.product_id
    WHERE p.status::text NOT IN ('rejected') AND pi.planned_date BETWEEN $1::date AND $2::date ${ownerSql("p.user_id", v1)}
    ORDER BY pi.planned_date, CASE pi.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, pi.sort_order`, v1);

  const v2: unknown[] = [from, to];
  const visits = await query(`SELECT v.id, (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text date, v.visited_at, v.status::text status, v.sales_rep_id rep_id, u.name rep_name,
      d.id doctor_id, d.name doctor_name, d.clinic_name, d.city, d.classification
    FROM visits v JOIN doctors d ON d.id=v.doctor_id JOIN users u ON u.id=v.sales_rep_id
    WHERE v.visited_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Riyadh') AND v.visited_at < (($2::date+1)::timestamp AT TIME ZONE 'Asia/Riyadh') ${ownerSql("v.sales_rep_id", v2)}
    ORDER BY v.visited_at`, v2);

  const v3: unknown[] = [from, to];
  let evWhere = "";
  if (u.role !== "admin") { v3.push(u.id); evWhere = ` AND (e.owner_id=$3 OR EXISTS (SELECT 1 FROM collaboration_requests cr WHERE cr.id=e.collaboration_request_id AND (cr.requester_id=$3 OR cr.target_user_id=$3)))`; }
  else if (owner) { v3.push(owner); evWhere = ` AND e.owner_id=$3`; }
  const events = await query(`SELECT e.id, e.title, COALESCE(e.description,'') description, e.event_type, e.status, e.starts_at, e.ends_at, e.owner_id rep_id, u.name rep_name,
      e.doctor_id, d.name doctor_name, e.task_id, e.visit_id, e.service_request_id, e.collaboration_request_id, (e.starts_at AT TIME ZONE 'Asia/Riyadh')::date::text date
    FROM calendar_events e JOIN users u ON u.id=e.owner_id LEFT JOIN doctors d ON d.id=e.doctor_id
    WHERE e.starts_at < (($2::date+1)::timestamp AT TIME ZONE 'Asia/Riyadh') AND e.ends_at > ($1::date::timestamp AT TIME ZONE 'Asia/Riyadh') ${evWhere}
    ORDER BY e.starts_at`, v3);

  const v4: unknown[] = [from, to];
  const fo = ownerSql("x.rep_id", v4);
  const followups = await query(`SELECT * FROM (
      SELECT 'visit:'||v.id id, v.follow_up_at::text date, COALESCE(v.follow_up_note,'') note, v.sales_rep_id rep_id, u.name rep_name, d.id doctor_id, d.name doctor_name, d.clinic_name,
        ${followupClosedSql()} done
      FROM visits v JOIN doctors d ON d.id=v.doctor_id JOIN users u ON u.id=v.sales_rep_id WHERE v.follow_up_at IS NOT NULL AND v.status::text<>'cancelled'
      UNION ALL
      SELECT 'doctor:'||f.id, f.due_at::text, concat_ws(' — ', NULLIF(f.title,''), NULLIF(f.note,'')), f.sales_rep_id, u.name, d.id, d.name, d.clinic_name,
        (f.completed_at IS NOT NULL OR f.status IN ('done','completed','closed'))
      FROM doctor_followups f JOIN doctors d ON d.id=f.doctor_id JOIN users u ON u.id=f.sales_rep_id WHERE f.due_at IS NOT NULL AND COALESCE(f.status,'open')<>'cancelled'
    ) x WHERE x.date BETWEEN $1 AND $2 ${fo} ORDER BY x.date`, v4);

  const v5: unknown[] = [from, to];
  let tw = "";
  if (owner) { v5.push(owner); tw = ` AND (t.assigned_to=$3 OR EXISTS(SELECT 1 FROM task_assignees ta WHERE ta.task_id=t.id AND ta.user_id=$3))`; }
  const tasks = await query(`SELECT t.id, t.title, t.due_date::text date, t.status::text status, t.priority::text priority, t.doctor_id
    FROM tasks t WHERE t.archived=false AND t.status::text NOT IN ('completed','failed') AND t.due_date BETWEEN $1::date AND $2::date ${tw} ORDER BY t.due_date`, v5);

  return { from, to, today: riyadhToday(), plan: plan.rows, visits: visits.rows, events: events.rows, followups: followups.rows, tasks: tasks.rows };
}

// ───────────── plan changes ─────────────
const EDITABLE = new Set(["draft", "pending", "needs_revision"]);
/** Same wording everywhere: the rep builds his plan, the admin only reviews it. */
export const ADMIN_PLAN_EDIT_ERROR = "يُعدّ المندوب الخطة بنفسه — يمكنك اعتمادها أو إعادتها إليه مع ملاحظة";

/** Pure: may this user change items of a plan owned by `ownerId` through the agenda? */
export function canEditPlanItems(u: { id: string; role: string }, ownerId: string) {
  return ownerId === u.id;
}

/** Pure: the days a plan's visits may sit on — its own dates, widened to its whole week for weekly plans. */
export function planRange(period: string, ps: string, pe: string) {
  if (period !== "weekly") return { from: ps, to: pe };
  const sun = weekStartOf(ps), sat = addDays(sun, 6);
  return { from: ps < sun ? ps : sun, to: pe > sat ? pe : sat };
}

async function tx<T>(fn: (db: Q) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client as unknown as Q);
    await client.query("COMMIT");
    return out;
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
}

/** Inside a transaction that holds the plan row: fold the op into the pending request, or open a new one. */
async function requestChange(db: Q, planId: string, u: Who, op: Record<string, unknown>, original: Record<string, unknown> | null, note: string, fallbackNote: string) {
  if (await mergeIntoPending(planId, op, original, note || "", db)) return;
  await db.query("INSERT INTO plan_edit_requests(plan_id, requested_by, note, proposed_items, original_items, status) VALUES($1,$2,$3,$4,$5,'pending')",
    [planId, u.id, note || fallbackNote, JSON.stringify([op]), JSON.stringify(original ? [original] : [])]);
}
/** A visit added or moved onto a day outside the plan's dates widens them (a weekly plan grows into an opened Fri/Sat). */
const widen = (db: Q, planId: string, date: string) => db.query("UPDATE plans SET period_start=LEAST(period_start,$2::date), period_end=GREATEST(period_end,$2::date), updated_at=now() WHERE id=$1", [planId, date]);
/** A change to an approved plan waits for the admin: one unread notice per plan, however many changes are merged into it. */
const changeRequested = (planId: string, message: string) => notify({ kind: "plan_change_request", to: { group: "staff" }, planId, message, once: true });
/** The admin is reviewing a pending plan: tell him it changed (once until he reads it). A plan sent back for changes waits for the rep to resubmit. */
async function afterDirectEdit(res: { status: number; edited?: { planId: string; status: string } }, u: Who) {
  if (res.edited?.status === "pending") await notify({ kind: "plan_updated", to: { group: "staff" }, planId: res.edited.planId, message: `${u.name} عدّل خطته المرسلة للاعتماد`, once: true });
  const { edited: _e, ...out } = res; void _e; return out;
}

const itemSql = `SELECT pi.id, pi.planned_date::text date, pi.doctor_id, p.id plan_id, p.user_id, p.status::text status, p.period::text period, p.period_start::text ps, p.period_end::text pe, d.name doctor_name
    FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN doctors d ON d.id=pi.doctor_id WHERE pi.id=$1`;

/** Move one planned visit to another day of its week (own plans only). Unapproved plan: direct; approved: a change request. */
export async function movePlanItem(u: Who, itemId: string, date: string, note: string) {
  const first = (await query(itemSql, [itemId])).rows[0] as Record<string, string> | undefined;
  if (!first) return { status: 404, error: "الزيارة غير موجودة" };
  if (!canEditPlanItems(u, first.user_id)) return { status: 403, error: u.role === "admin" ? ADMIN_PLAN_EDIT_ERROR : "Forbidden" };
  const res = await tx(async db => {
    await db.query("SELECT 1 FROM plans WHERE id=$1 FOR UPDATE", [first.plan_id]);
    const it = (await db.query(itemSql, [itemId])).rows[0] as Record<string, string> | undefined;
    if (!it) return { status: 404, error: "الزيارة غير موجودة" };
    if (it.date === date) return { status: 200, ok: true };
    const r = planRange(it.period, it.ps, it.pe);
    if (date < r.from || date > r.to) return { status: 400, error: `اليوم الجديد خارج أسبوع الخطة (${r.from} → ${r.to})` };
    if (date < riyadhToday()) return { status: 400, error: "لا يمكن النقل إلى يوم مضى" };
    if ((await closedDates(db, it.user_id, [date])).length) return { status: 400, error: CLOSED_DAY_ERROR };
    if (EDITABLE.has(it.status)) {
      await db.query("UPDATE plan_items SET planned_date=$2 WHERE id=$1", [itemId, date]);
      await widen(db, it.plan_id, date);
      await db.query("INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'move','plan_item',$2,$3)", [u.id, itemId, JSON.stringify({ from: it.date, to: date })]);
      return { status: 200, ok: true, edited: { planId: it.plan_id, status: it.status } };
    }
    const dup = await db.query("SELECT 1 FROM plan_edit_requests WHERE plan_id=$1 AND status='pending' AND proposed_items @> $2::jsonb", [it.plan_id, JSON.stringify([{ item_id: itemId }])]);
    if (dup.rowCount) return { status: 409, error: "يوجد طلب تعديل على هذه الزيارة بانتظار رد المدير" };
    const op = { op: "move", item_id: itemId, doctor_id: it.doctor_id, doctor_name: it.doctor_name, from: it.date, to: date };
    await requestChange(db, it.plan_id, u, op, { item_id: itemId, date: it.date }, note, "نقل زيارة");
    return { status: 202, requested: true, notify: `${u.name} طلب نقل زيارة ${it.doctor_name} من ${it.date} إلى ${date}`, planId: it.plan_id };
  });
  if ("notify" in res && res.notify) { await changeRequested(res.planId, res.notify); return { status: 202, requested: true }; }
  return afterDirectEdit(res, u);
}

/** Add a doctor visit on a day to the rep's plan for that week; with no plan yet, the week's draft is created. Approved plan: a change request. */
export async function addPlanItem(u: Who, ownerId: string, date: string, doctorId: string, productId: string | null, note: string) {
  if (!canEditPlanItems(u, ownerId)) return { status: 403, error: u.role === "admin" ? ADMIN_PLAN_EDIT_ERROR : "Forbidden" };
  if (date < riyadhToday()) return { status: 400, error: "لا يمكن الإضافة إلى يوم مضى" };
  const doc = (await query<{ name: string }>("SELECT name FROM doctors WHERE id=$1 AND status='active'", [doctorId])).rows[0];
  if (!doc) return { status: 400, error: "الطبيب غير موجود" };
  const sun = weekStartOf(date), sat = addDays(sun, 6);
  const res = await tx(async db => {
    // same per-rep lock as approval and the auto draft, so two taps cannot open two plans for one week
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1::text))", [ownerId]);
    if ((await closedDates(db, ownerId, [date])).length) return { status: 400, error: CLOSED_DAY_ERROR };
    const plans = (await db.query(`SELECT id, status::text status, period::text period, period_start::text ps, period_end::text pe FROM plans WHERE user_id=$1 AND status::text<>'rejected'
        AND period_start<=$3::date AND period_end>=$2::date ORDER BY (period_start<=$4::date AND period_end>=$4::date) DESC, (status::text<>'approved') DESC, period_start DESC FOR UPDATE`, [ownerId, sun, sat, date])).rows as Array<{ id: string; status: string; period: string; ps: string; pe: string }>;
    const target = plans.find(p => { const r = planRange(p.period, p.ps, p.pe); return date >= r.from && date <= r.to; });
    if (target && (await db.query("SELECT 1 FROM plan_items WHERE plan_id=$1 AND doctor_id=$2 AND planned_date=$3::date", [target.id, doctorId, date])).rowCount)
      return { status: 409, error: `${doc.name} في خطة هذا اليوم بالفعل` };
    const insert = async (planId: string) => {
      await db.query(`INSERT INTO plan_items(plan_id, doctor_id, planned_date, product_id, note, priority, sort_order)
        VALUES($1,$2,$3,$4,$5,'medium',COALESCE((SELECT max(sort_order)+1 FROM plan_items WHERE plan_id=$1),0))`, [planId, doctorId, date, productId, note]);
      await widen(db, planId, date);
    };
    if (target && EDITABLE.has(target.status)) { await insert(target.id); return { status: 201, ok: true, planId: target.id, edited: { planId: target.id, status: target.status } }; }
    if (target) { // approved plan → change request
      const op = { op: "add", doctor_id: doctorId, doctor_name: doc.name, product_id: productId, to: date, note };
      await requestChange(db, target.id, u, op, null, note, "إضافة زيارة");
      return { status: 202, requested: true, notify: { planId: target.id, msg: `${u.name} طلب إضافة زيارة ${doc.name} يوم ${date}` } };
    }
    // no plan for this week yet → the week's draft, which the rep sends for approval when ready
    const p = await db.query(`INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly',$2,$3,'draft') RETURNING id`, [ownerId, sun, sat]);
    await insert(p.rows[0].id);
    return { status: 201, ok: true, planId: p.rows[0].id as string, newPlan: true };
  });
  if ("notify" in res && res.notify) { await changeRequested(res.notify.planId, res.notify.msg); return { status: 202, requested: true }; }
  return afterDirectEdit(res, u);
}

/** Take a visit out of the rep's own plan, with a reason. Unapproved plan: removed now. Approved plan: a change request for the manager. */
export async function removePlanItem(u: Who, itemId: string, reason: string) {
  const first = (await query(itemSql, [itemId])).rows[0] as Record<string, string> | undefined;
  if (!first) return { status: 404, error: "الزيارة غير موجودة" };
  if (!canEditPlanItems(u, first.user_id)) return { status: 403, error: u.role === "admin" ? ADMIN_PLAN_EDIT_ERROR : "Forbidden" };
  const res = await tx(async db => {
    await db.query("SELECT 1 FROM plans WHERE id=$1 FOR UPDATE", [first.plan_id]);
    const it = (await db.query(itemSql, [itemId])).rows[0] as Record<string, string> | undefined;
    if (!it) return { status: 404, error: "الزيارة غير موجودة" };
    if (it.date < riyadhToday()) return { status: 400, error: "لا يمكن تعديل الأيام الماضية" };
    if (EDITABLE.has(it.status)) {
      await db.query("DELETE FROM plan_items WHERE id=$1", [itemId]);
      await db.query("UPDATE plans SET updated_at=now() WHERE id=$1", [it.plan_id]);
      await db.query("INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'remove','plan_item',$2,$3)", [u.id, itemId, JSON.stringify({ date: it.date, doctor: it.doctor_name, reason })]);
      return { status: 200, ok: true, edited: { planId: it.plan_id, status: it.status } };
    }
    const dup = await db.query("SELECT 1 FROM plan_edit_requests WHERE plan_id=$1 AND status='pending' AND proposed_items @> $2::jsonb", [it.plan_id, JSON.stringify([{ item_id: itemId }])]);
    if (dup.rowCount) return { status: 409, error: "يوجد طلب تعديل على هذه الزيارة بانتظار رد المدير" };
    const op = { op: "remove", item_id: itemId, doctor_id: it.doctor_id, doctor_name: it.doctor_name, date: it.date };
    const n = reason ? `حذف ${it.doctor_name}: ${reason}` : `حذف ${it.doctor_name}`;
    await requestChange(db, it.plan_id, u, op, { item_id: itemId, date: it.date }, n, n);
    return { status: 202, requested: true, notify: `${u.name} طلب حذف زيارة ${it.doctor_name} يوم ${it.date}${reason ? ` — ${reason}` : ""}`, planId: it.plan_id };
  });
  if ("notify" in res && res.notify) { await changeRequested(res.planId, res.notify); return { status: 202, requested: true }; }
  return afterDirectEdit(res, u);
}

export async function listChangeRequests(u: Who) {
  const r = await query(`SELECT r.id, r.plan_id, r.note, r.proposed_items, r.status, r.created_at, u.name requested_by_name, u.id requested_by, p.period_start::text ps, p.period_end::text pe
    FROM plan_edit_requests r JOIN users u ON u.id=r.requested_by JOIN plans p ON p.id=r.plan_id
    WHERE r.status='pending' ${u.role === "admin" ? "" : "AND r.requested_by=$1"} ORDER BY r.created_at`, u.role === "admin" ? [] : [u.id]);
  return r.rows.map(({ proposed_items, ...x }) => ({ ...x, what: requestWhat(proposed_items || []) }));
}

/** Pure: the dates a change request would put visits on (move / add targets, and every day of a replacement). */
export function requestDates(ops: Array<Record<string, unknown>>): string[] {
  const out = new Set<string>();
  for (const o of ops) {
    if ((o.op === "move" || o.op === "add") && o.to) out.add(String(o.to).slice(0, 10));
    if (o.op === "replace" && Array.isArray(o.items)) for (const x of o.items as Array<{ planned_date: string }>) out.add(String(x.planned_date).slice(0, 10));
  }
  return [...out].sort();
}

export async function reviewChangeRequest(u: Who, id: string, approve: boolean, adminNote: string) {
  return tx(async db => {
    const r = await db.query(`SELECT r.*, p.user_id owner, p.period::text period, p.period_start::text ps, p.period_end::text pe
      FROM plan_edit_requests r JOIN plans p ON p.id=r.plan_id WHERE r.id=$1 FOR UPDATE OF r, p`, [id]);
    const req = r.rows[0];
    if (!req) return { status: 404, error: "الطلب غير موجود" };
    if (req.status !== "pending") return { status: 409, error: "تم اتخاذ قرار بشأن هذا الطلب بالفعل" };
    const ops = req.proposed_items as Array<Record<string, string>>;
    if (approve) {
      // the request may be days old: the days it targets must still be ahead, open, and inside the plan's week
      const dates = requestDates(ops), today = riyadhToday(), range = planRange(req.period, req.ps, req.pe);
      const changed = ops.some(o => o.op === "replace") ? [] : dates;
      if (changed.some(d => d < today)) return { status: 409, error: "الطلب يضع زيارة في يوم مضى — ارفضه واطلب من المندوب طلبًا جديدًا" };
      if (dates.some(d => d < range.from || d > range.to)) return { status: 409, error: "الطلب يضع زيارة خارج أسبوع الخطة" };
      if ((await closedDates(db, req.owner, dates)).length) return { status: 409, error: "الطلب يضع زيارة في يوم عطلة لم يفتحه المندوب" };
      for (const op of ops) {
        if (op.op === "move") await db.query("UPDATE plan_items SET planned_date=$2 WHERE id=$1 AND plan_id=$3", [op.item_id, op.to, req.plan_id]);
        if (op.op === "add") await db.query(`INSERT INTO plan_items(plan_id, doctor_id, planned_date, product_id, note, priority, sort_order)
          VALUES($1,$2,$3,$4,$5,'medium',COALESCE((SELECT max(sort_order)+1 FROM plan_items WHERE plan_id=$1),0))`, [req.plan_id, op.doctor_id, op.to, op.product_id || null, op.note || ""]);
        if (op.op === "remove") await db.query("DELETE FROM plan_items WHERE id=$1 AND plan_id=$2", [op.item_id, req.plan_id]);
        if (op.op === "replace") await applyReplace(db, req.plan_id, (op as unknown as { items: never[] }).items);
      }
      for (const d of dates) await widen(db, req.plan_id, d);
      await db.query("UPDATE plans SET updated_at=now() WHERE id=$1", [req.plan_id]);
    }
    await db.query("UPDATE plan_edit_requests SET status=$2, admin_note=$3, reviewed_by=$4, reviewed_at=now() WHERE id=$1", [id, approve ? "approved" : "rejected", adminNote, u.id]);
    const what = requestWhat(ops);
    await notify({ kind: approve ? "plan_change_approved" : "plan_change_rejected", to: req.requested_by, planId: req.plan_id,
      message: `${approve ? "تمت الموافقة على" : "تم رفض"} طلبك: ${what}${adminNote ? ` — ${adminNote}` : ""}` }, db);
    await db.query("INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,$2,'plan_edit_request',$3,$4)", [u.id, approve ? "approve" : "reject", id, what]);
    return { status: 200, ok: true };
  });
}
