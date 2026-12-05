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

// Account removal must use the audited, session-revoking lifecycle route instead.
export async function DELETE(_req: Request, _context: { params: Promise<{ id: string }> }) {
  return NextResponse.json({ error: "حذف المستخدم غير متاح؛ استخدم إيقاف الحساب" }, { status: 405, headers: { Allow: "PATCH" } });
}
