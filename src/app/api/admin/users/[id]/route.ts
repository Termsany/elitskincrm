import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { currentSessionHash, getCurrentUser, revokeSessions } from "@/lib/session";
import { badId, validIds } from "@/lib/ids";
import { hashPassword } from "@/lib/auth";
import { userUpsertSchema } from "@/lib/validation";
import { validateUserAdminEdit } from "@/lib/user-admin";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin" || user.manager) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!validIds(await params)) return badId();
  const { id } = await params;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const parsed = userUpsertSchema.partial().safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const d = parsed.data;
  const sets: string[] = [];
  const vals: unknown[] = [];
  let idx = 1;
  if (d.name !== undefined) { sets.push(`name=$${idx++}`); vals.push(d.name); }
  if (d.job_title !== undefined) { sets.push(`job_title=$${idx++}`); vals.push(d.job_title || ""); }
  if (d.email !== undefined) { sets.push(`email=lower($${idx++})`); vals.push(d.email); }
  if (d.role !== undefined) { sets.push(`role=$${idx++}`); vals.push(d.role); if (d.role !== "sales_rep" && d.assigned_product_id === undefined) sets.push("assigned_product_id=NULL"); }
  if (d.assigned_product_id !== undefined) { sets.push(`assigned_product_id=$${idx++}`); vals.push(d.assigned_product_id || null); }
  if (d.active !== undefined) { sets.push(`active=$${idx++}`); vals.push(d.active); }
  const newPassword = !!(d.password && String(d.password).trim().length >= 8);
  if (newPassword) {
    sets.push(`password_hash=$${idx++}`); vals.push(await hashPassword(String(d.password)));
  }
  if (sets.length === 0) return NextResponse.json({ error: "لا تغييرات" }, { status: 400 });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query("SELECT role,assigned_product_id,active,email FROM users WHERE id=$1 FOR UPDATE", [id]);
    if (!current.rows[0]) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 });
    }
    const prior = current.rows[0];
    // reps are edited from their profile (/api/admin/reps/[id]) and stopped through its lifecycle route
    if (prior.role === "sales_rep") {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "عدّل بيانات المندوب من صفحته في «المناديب»" }, { status: 400 });
    }
    const nextRole = d.role ?? prior.role;
    const nextProduct = d.assigned_product_id !== undefined ? d.assigned_product_id : (nextRole === "admin" && d.role !== undefined ? null : prior.assigned_product_id);
    const nextActive = d.active !== undefined ? d.active : prior.active;
    const validation = validateUserAdminEdit({ actorId: user.id, targetId: id, role: nextRole, assignedProductId: nextRole === "sales_rep" ? nextProduct : null, active: nextActive });
    if (validation) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: validation }, { status: 400 });
    }
    vals.push(id);
    await client.query(`UPDATE users SET ${sets.join(", ")} WHERE id=$${idx}`, vals);
    // A role switch also invalidates credentials carrying the previous authorization role.
    if ((prior.active && !nextActive) || prior.role !== nextRole) {
      await client.query("DELETE FROM sessions WHERE user_id=$1", [id]);
    } else if (newPassword || (d.email !== undefined && d.email.toLowerCase() !== String(prior.email).toLowerCase())) {
      // new credentials: sign the user out everywhere (an admin editing himself keeps this session)
      await revokeSessions(id, id === user.id ? await currentSessionHash() : null, client);
    }
    await client.query("INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'update','user',$2,$3)", [user.id, id, JSON.stringify({ role: nextRole, active: nextActive, assigned_product_id: nextRole === "sales_rep" ? nextProduct : null })]);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch {
    await client.query("ROLLBACK");
    return NextResponse.json({ error: "تعذر تحديث المستخدم" }, { status: 500 });
  } finally {
    client.release();
  }
}

/** Work records that keep a user from being deleted: the history is the company's, so it is never cascaded away. */
const RECORDS: Array<[label: string, sql: string]> = [
  ["زيارة", "SELECT count(*) FROM visits WHERE sales_rep_id=$1"],
  ["خطة", "SELECT count(*) FROM plans WHERE user_id=$1"],
  ["مصروف أو عهدة", "SELECT count(*) FROM expenses WHERE rep_id=$1"],
  ["متابعة تحصيل", "SELECT count(*) FROM collection_followups WHERE rep_id=$1"],
  ["متابعة طبيب", "SELECT count(*) FROM doctor_followups WHERE sales_rep_id=$1"],
  ["جلسة تعريف بمنتج", "SELECT count(*) FROM detailing_sessions WHERE rep_id=$1"],
  ["طلب", "SELECT (SELECT count(*) FROM service_requests WHERE requester_id=$1) + (SELECT count(*) FROM doctor_requests WHERE requester_id=$1)"],
  ["مهمة", "SELECT count(*) FROM tasks WHERE assigned_to=$1 OR created_by=$1"],
  ["سجل مبيعات أو هدف", "SELECT (SELECT count(*) FROM rep_monthly_sales WHERE rep_id=$1) + (SELECT count(*) FROM targets WHERE user_id=$1) + (SELECT count(*) FROM rep_target_years WHERE rep_id=$1) + (SELECT count(*) FROM rep_target_versions WHERE rep_id=$1) + (SELECT count(*) FROM forecast_versions WHERE rep_id=$1)"],
  ["ملف أو مستند", "SELECT (SELECT count(*) FROM library_files WHERE owner_id=$1) + (SELECT count(*) FROM document_assets WHERE owner_id=$1) + (SELECT count(*) FROM sign_requests WHERE requested_by=$1)"],
  ["سجل دوام أو موعد", "SELECT (SELECT count(*) FROM office_time WHERE user_id=$1) + (SELECT count(*) FROM calendar_events WHERE owner_id=$1)"],
];

/**
 * The owner deletes an account that has no work history (created by mistake, or emptied by «تصفير البيانات»).
 * A user with records is refused with what is left; stopping the account keeps him and his history.
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin" || user.manager) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!validIds(await params)) return badId();
  const { id } = await params;
  if (id === user.id) return NextResponse.json({ error: "لا يمكنك حذف حسابك" }, { status: 400 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query("SELECT name,email,role FROM users WHERE id=$1 FOR UPDATE", [id]);
    const target = found.rows[0] as { name: string; email: string; role: string } | undefined;
    if (!target) { await client.query("ROLLBACK"); return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 }); }
    if (target.role === "admin") { await client.query("ROLLBACK"); return NextResponse.json({ error: "لا يُحذف حساب مالك" }, { status: 400 }); }
    const blockers: Array<{ label: string; count: number }> = [];
    for (const [label, sql] of RECORDS) {
      const count = Number(Object.values((await client.query(sql, [id])).rows[0] ?? {})[0] ?? 0);
      if (count > 0) blockers.push({ label, count });
    }
    if (blockers.length) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "لا يمكن حذف الحساب لأن له سجلات عمل. أوقف الحساب للإبقاء على سجلاته، أو صفّر بياناته التشغيلية ثم احذفه.", blockers }, { status: 409 });
    }
    await client.query("DELETE FROM users WHERE id=$1", [id]);
    await client.query("INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'delete','user',$2,$3)", [user.id, id, JSON.stringify(target)]);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    // a reference the list above does not cover (an approval or review he made) still keeps the account
    if ((e as { code?: string }).code === "23503") return NextResponse.json({ error: "لا يمكن حذف الحساب لأنه مرتبط بسجلات أخرى (اعتمادات أو مراجعات قام بها). أوقف الحساب بدلًا من حذفه." }, { status: 409 });
    console.error("user delete failed", e);
    return NextResponse.json({ error: "تعذر حذف الحساب" }, { status: 500 });
  } finally {
    client.release();
  }
}
