import { NextResponse } from "next/server";
import { z } from "zod";
import { pool } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { hashPassword } from "@/lib/auth";
import { UUID_RE } from "@/lib/fmt";

/** The owner edits a rep's account and HR file here (sign-in, job, products, pay). Targets are set in target planning; deactivation in ./lifecycle. */
const day = z.string().regex(/^\d{4}-\d\d-\d\d$/).nullable().or(z.literal(""));
const schema = z.object({
  name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(254), job_title: z.string().trim().max(120),
  assigned_product_id: z.string().uuid(), product_ids: z.array(z.string().uuid()).max(50),
  university: z.string().trim().max(120), hire_date: day, iqama_expiry: day, salary: z.number().min(0).max(1e7),
  password: z.string().min(8).max(128).or(z.literal("")),
}).partial().strict();

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "admin" || admin.manager) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "المعرف غير صالح" }, { status: 400 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  const { product_ids, password, ...d } = parsed.data;
  const sets: string[] = [], vals: unknown[] = [];
  for (const [k, v] of Object.entries(d)) { vals.push(k === "email" ? String(v).toLowerCase() : v === "" && (k === "hire_date" || k === "iqama_expiry") ? null : v); sets.push(`${k}=$${vals.length}`); }
  if (password) { vals.push(await hashPassword(password)); sets.push(`password_hash=$${vals.length}`); }
  if (!sets.length && !product_ids) return NextResponse.json({ error: "لا تغييرات" }, { status: 400 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cur = (await client.query("SELECT email FROM users WHERE id=$1 AND role='sales_rep' FOR UPDATE", [id])).rows[0];
    if (!cur) { await client.query("ROLLBACK"); return NextResponse.json({ error: "المندوب غير موجود" }, { status: 404 }); }
    if (sets.length) { vals.push(id); await client.query(`UPDATE users SET ${sets.join(", ")} WHERE id=$${vals.length}`, vals); }
    if (product_ids) {
      await client.query("DELETE FROM rep_products WHERE rep_id=$1", [id]);
      for (const pid of new Set(product_ids)) await client.query("INSERT INTO rep_products(rep_id,product_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [id, pid]);
    }
    // new credentials sign the rep out everywhere
    if (password || (d.email && d.email.toLowerCase() !== String(cur.email).toLowerCase())) await client.query("DELETE FROM sessions WHERE user_id=$1", [id]);
    await client.query("INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'update','sales_rep',$2,$3)", [admin.id, id, JSON.stringify({ fields: [...Object.keys(d), ...(password ? ["password"] : []), ...(product_ids ? ["products"] : [])] })]);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (e) {
    await client.query("ROLLBACK");
    const dup = String((e as Error)?.message || "").includes("unique");
    return NextResponse.json({ error: dup ? "البريد مستخدم من قبل" : "تعذر حفظ بيانات المندوب" }, { status: dup ? 409 : 400 });
  } finally { client.release(); }
}
