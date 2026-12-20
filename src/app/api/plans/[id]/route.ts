import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { pool, query, transaction } from "@/lib/db";
import { planItemsNow, planRequests } from "@/lib/plan-changes";
import { notify, pushSoon } from "@/lib/notifications/notify";
import { ADMIN_PLAN_EDIT_ERROR } from "@/lib/agenda";
import { planPeriodLabel } from "@/lib/plan-week-core";
import { badId, validIds } from "@/lib/ids";
import { itemDone } from "@/lib/rep-metrics";

const DECISIONS = ["approved", "rejected", "needs_revision"];

/** One plan: its visits (with done = a completed / follow-up visit that day), comments, and the pending change request with its history. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const { id } = await params;
  const r = await query(`SELECT p.id, p.user_id, u.name user_name, p.period::text period, p.period_start::text period_start, p.period_end::text period_end, p.status::text status,
      COALESCE(p.admin_note,'') admin_note, p.created_at, p.approved_at, u2.name approved_by_name
    FROM plans p JOIN users u ON u.id=p.user_id LEFT JOIN users u2 ON u2.id=p.approved_by WHERE p.id=$1`, [id]);
  const plan = r.rows[0] as Record<string, unknown> | undefined;
  if (!plan) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  if (user.role !== "admin" && String(plan.user_id) !== user.id) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const [items, comments, current] = await Promise.all([
    query(`SELECT pi.id, pi.planned_date::text planned_date, pi.doctor_id, d.name doctor_name, d.clinic_name, d.city, NULLIF(upper(d.classification),'') cls, pr.name product_name, COALESCE(pi.note,'') note,
        ${itemDone("pi", "pp")} done
      FROM plan_items pi JOIN plans pp ON pp.id=pi.plan_id JOIN doctors d ON d.id=pi.doctor_id LEFT JOIN products pr ON pr.id=pi.product_id WHERE pi.plan_id=$1 ORDER BY pi.planned_date, pi.sort_order`, [id]),
    query(`SELECT c.id, c.body, c.created_at, u.name user_name FROM task_comments c JOIN users u ON u.id=c.user_id WHERE c.plan_id=$1 ORDER BY c.created_at`, [id]),
    planItemsNow({ query }, id),
  ]);
  const changes = await planRequests(id, current);
  return NextResponse.json({ plan, items: items.rows, comments: comments.rows, change_request: changes.request, change_history: changes.history });
}

/**
 * Admin: decide on a plan waiting for approval (a note is required to reject it or send it back).
 * Rep: send his own draft, or a plan sent back for changes, for approval; or take back a plan still waiting (withdraw). Visits themselves are edited through agenda/plan-items.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const { id } = await params;
  const body = await req.json().catch(() => null) as { status?: unknown; admin_note?: unknown; submit?: unknown; withdraw?: unknown } | null;
  if (!body) return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });

  if (user.role === "admin") {
    const status = String(body.status || ""), note = String(body.admin_note || "").trim().slice(0, 1000);
    if (!DECISIONS.includes(status)) return NextResponse.json({ error: ADMIN_PLAN_EDIT_ERROR }, { status: 403 });
    if (status !== "approved" && note.length < 3) return NextResponse.json({ error: status === "rejected" ? "اكتب سبب الرفض" : "اكتب المطلوب تعديله" }, { status: 400 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const cur = (await client.query(`SELECT user_id, status::text status, period::text period, period_start::text ps, period_end::text pe FROM plans WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) { await client.query("ROLLBACK"); return NextResponse.json({ error: "غير موجود" }, { status: 404 }); }
      if (cur.status !== "pending") { await client.query("ROLLBACK"); return NextResponse.json({ error: "تم اتخاذ قرار على هذه الخطة بالفعل — حدّث الصفحة" }, { status: 409 }); }
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1::text))`, [cur.user_id]);
      if (status === "approved") {
        const overlap = await client.query(`SELECT 1 FROM plans WHERE user_id=$1 AND id<>$2 AND status='approved' AND period_start<=$4::date AND period_end>=$3::date LIMIT 1`, [cur.user_id, id, cur.ps, cur.pe]);
        if (overlap.rowCount) { await client.query("ROLLBACK"); return NextResponse.json({ error: "توجد خطة معتمدة أخرى لنفس المندوب في هذه التواريخ" }, { status: 409 }); }
      }
      await client.query(`UPDATE plans SET status=$1, admin_note=$2, approved_by=$3, approved_at=$4, updated_at=now() WHERE id=$5`, [status, note, user.id, status === "approved" ? new Date().toISOString() : null, id]);
      const label = `خطتك ال${planPeriodLabel(cur.period)} (${cur.ps})`;
      const msg = status === "approved" ? `اعتُمدت ${label}` : status === "rejected" ? `رُفضت ${label}: ${note}` : `مطلوب تعديل ${label}: ${note}`;
      await notify({ kind: `plan_${status as "approved" | "rejected" | "needs_revision"}`, to: cur.user_id, planId: id, message: msg }, client);
      await client.query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,$2,'plan',$3,$4)`, [user.id, status, id, JSON.stringify({ from: cur.status, to: status, note })]);
      await client.query("COMMIT");
      return NextResponse.json({ ok: true });
    } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
  }

  // the rep takes back a plan the manager has not decided on yet, to edit it. The status change and its audit row are one
  // transaction: a failed audit insert leaves the plan pending, and an approval racing this one makes exactly one of them win
  // (the UPDATE waits for the other's row lock and re-checks status='pending').
  if (body.withdraw === true) {
    const done = await transaction(async c => {
      const back = await c.query(`UPDATE plans SET status='draft', updated_at=now() WHERE id=$1 AND user_id=$2 AND status::text='pending' RETURNING id`, [id, user.id]);
      if (!back.rowCount) return false;
      await c.query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'withdrawn','plan',$2,$3)`, [user.id, id, JSON.stringify({ from: "pending", to: "draft" })]);
      return true;
    });
    if (!done) return NextResponse.json({ error: "لا يمكن سحب هذه الخطة — ربما اعتُمدت بالفعل. حدّث الصفحة" }, { status: 409 });
    return NextResponse.json({ ok: true });
  }
  if (body.submit !== true) return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  // sending the plan and recording the manager's notification are one transaction: no «pending» plan nobody was told about
  const sent = await transaction(async c => {
    const r = await c.query<{ ps: string }>(`UPDATE plans SET status='pending', updated_at=now() WHERE id=$1 AND user_id=$2 AND status::text IN ('draft','needs_revision')
        AND EXISTS (SELECT 1 FROM plan_items pi WHERE pi.plan_id=plans.id) RETURNING period_start::text ps`, [id, user.id]);
    if (!r.rowCount) return null;
    await notify({ kind: "plan_pending", to: { group: "staff" }, planId: id, message: `${user.name} أرسل خطة أسبوع ${r.rows[0].ps} للاعتماد` }, c);
    return r.rows[0];
  });
  if (!sent) {
    const cur = (await query<{ user_id: string; status: string; n: number }>(`SELECT user_id, status::text status, (SELECT count(*)::int FROM plan_items pi WHERE pi.plan_id=plans.id) n FROM plans WHERE id=$1`, [id])).rows[0];
    if (!cur) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
    if (cur.user_id !== user.id) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
    if (!cur.n) return NextResponse.json({ error: "أضف زيارة واحدة على الأقل قبل الإرسال" }, { status: 400 });
    return NextResponse.json({ error: "أُرسلت هذه الخطة بالفعل — حدّث الصفحة" }, { status: 409 });
  }
  pushSoon(); // the notification is committed: send it to phones now instead of on the worker's next minute
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const { id } = await params;
  const existing = await query(`SELECT user_id, status FROM plans WHERE id=$1`, [id]);
  if (!existing.rows[0]) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  if (user.role !== "admin" && String(existing.rows[0].user_id) !== user.id) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  if (user.role !== "admin" && String(existing.rows[0].status) === "approved") return NextResponse.json({ error: "الخطة المعتمدة لا يمكن حذفها إلا بواسطة المدير" }, { status: 400 });
  // Hard delete: items, comments, notifications and change requests cascade, so the plan disappears for admin and rep alike.
  await query(`DELETE FROM plans WHERE id=$1`, [id]);
  await query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'delete','plan',$2,$3)`, [user.id, id, `status ${String(existing.rows[0].status)} · owner ${String(existing.rows[0].user_id)}`]).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
