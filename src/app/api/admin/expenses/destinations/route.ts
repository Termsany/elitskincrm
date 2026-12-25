import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { query } from "@/lib/db";
import { UUID_RE } from "@/lib/ids";

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const amountOf = (v: unknown) => { const n = Math.round(Number(v) * 100) / 100; return Number.isFinite(n) && n > 0 && n <= 100000 ? n : null; };
const nameOf = (v: unknown) => { const s = String(v ?? "").trim().replace(/\s+/g, " "); return s.length >= 2 && s.length <= 60 ? s : null; };
const taken = (e: unknown) => (e as { code?: string })?.code === "23505";

/** The owner adds a fixed trip to a category: POST { category_id, name, amount }. */
export async function POST(req: Request) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  const name = nameOf(b?.name), amount = amountOf(b?.amount);
  if (!b || typeof b.category_id !== "string" || !UUID_RE.test(b.category_id)) return bad("بند غير صحيح");
  if (!name) return bad("اكتب اسم الوجهة");
  if (amount === null) return bad("اكتب مبلغًا أكبر من صفر");
  if (!(await query("SELECT 1 FROM expense_categories WHERE id=$1", [b.category_id])).rowCount) return bad("بند غير صحيح");
  try {
    const r = await query<{ id: string }>(`INSERT INTO expense_destinations(category_id, name, amount, sort)
      VALUES($1,$2,$3,(SELECT COALESCE(max(sort),0)+1 FROM expense_destinations WHERE category_id=$1)) RETURNING id`, [b.category_id, name, amount]);
    await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'create','expense_destination',$2,$3)", [user.id, r.rows[0].id, JSON.stringify({ name, amount })]);
    return NextResponse.json({ id: r.rows[0].id }, { status: 201 });
  } catch (e) { if (taken(e)) return bad("هذه الوجهة موجودة في البند", 409); throw e; }
}

/** The owner changes a trip's name, amount or whether reps can pick it: PATCH { id, name, amount, active }. Recorded expenses keep their amount. */
export async function PATCH(req: Request) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  const name = nameOf(b?.name), amount = amountOf(b?.amount);
  if (!b || typeof b.id !== "string" || !UUID_RE.test(b.id)) return bad("وجهة غير صحيحة");
  if (!name) return bad("اكتب اسم الوجهة");
  if (amount === null) return bad("اكتب مبلغًا أكبر من صفر");
  if (typeof b.active !== "boolean") return bad("قيم غير صحيحة");
  try {
    const r = await query("UPDATE expense_destinations SET name=$2, amount=$3, active=$4, updated_at=now() WHERE id=$1", [b.id, name, amount, b.active]);
    if (!r.rowCount) return bad("الوجهة غير موجودة", 404);
    await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'update','expense_destination',$2,$3)", [user.id, b.id, JSON.stringify({ name, amount, active: b.active })]);
    return NextResponse.json({ ok: true });
  } catch (e) { if (taken(e)) return bad("هذه الوجهة موجودة في البند", 409); throw e; }
}
