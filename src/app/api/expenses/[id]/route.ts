import { NextResponse } from "next/server";
import { unlink } from "node:fs/promises";
import { requireUser } from "@/lib/guard";
import { pool, transaction } from "@/lib/db";
import { badId, validIds } from "@/lib/ids";
import { categories, checkCustodyFunds, parseExpense, ExpenseError } from "@/lib/expenses";

const err = (e: unknown) => e instanceof ExpenseError ? NextResponse.json({ error: e.message }, { status: e.status }) : (console.error("expense", e), NextResponse.json({ error: "حدث خطأ، حاول مرة ثانية" }, { status: 500 }));

/** The owning rep can edit an expense only while it is still pending. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const { id } = await params;
  try {
    const x = parseExpense(await req.json().catch(() => null), await categories());
    await transaction(async c => {
      const cur = (await c.query("SELECT amount::float8 amount, paid_from_custody FROM expenses WHERE id=$1 AND rep_id=$2 AND status='pending' FOR UPDATE", [id, user.id])).rows[0] as { amount: number; paid_from_custody: boolean } | undefined;
      if (!cur) throw new ExpenseError("لا يمكنك تعديل هذا المصروف (تمت مراجعته أو لا يخصك)", 409);
      // its own pending amount is already held in the custody; only the difference has to be free
      if (x.paid_from_custody) await checkCustodyFunds(c, user.id, x.amount, cur.paid_from_custody ? cur.amount : 0);
      await c.query(`UPDATE expenses SET category_id=$3, expense_date=$4, amount=$5, vat_amount=$6, merchant=$7, description=$8, doctor_id=$9, paid_from_custody=$10, destination_id=$11, updated_at=now()
        WHERE id=$1 AND rep_id=$2`, [id, user.id, x.category_id, x.expense_date, x.amount, x.vat_amount, x.merchant, x.description, x.doctor_id, x.paid_from_custody, x.destination_id]);
    });
    return NextResponse.json({ ok: true });
  } catch (e) { return err(e); }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const { id } = await params;
  const client = await pool.connect(); let files: string[] = [];
  try {
    await client.query("BEGIN");
    const e = await client.query("SELECT rep_id, status FROM expenses WHERE id=$1 FOR UPDATE", [id]);
    if (!e.rows[0]) { await client.query("ROLLBACK"); return NextResponse.json({ error: "غير موجود" }, { status: 404 }); }
    if (e.rows[0].rep_id !== user.id || e.rows[0].status !== "pending") { await client.query("ROLLBACK"); return NextResponse.json({ error: "يمكنك حذف مصروفاتك التي ما زالت بانتظار الاعتماد فقط" }, { status: 409 }); }
    files = (await client.query("SELECT file_path FROM expense_receipts WHERE expense_id=$1", [id])).rows.map((r: { file_path: string }) => r.file_path);
    await client.query("DELETE FROM expenses WHERE id=$1", [id]);
    await client.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id) VALUES($1,'delete','expense',$2)", [user.id, id]);
    await client.query("COMMIT");
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); return err(e); } finally { client.release(); }
  await Promise.all(files.map(f => unlink(f).catch(() => undefined)));
  return NextResponse.json({ ok: true });
}
