import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { pool, query, transaction } from "@/lib/db";
import { UUID_RE } from "@/lib/ids";
import { categories, checkCustodyFunds, EXPENSE_LIST_CAP, listExpenses, parseExpense, ExpenseError } from "@/lib/expenses";
import { custodyAvailable } from "@/lib/custody";
import { isIsoDate } from "@/lib/validation";
import { notify } from "@/lib/notifications/notify";

const err = (e: unknown) => e instanceof ExpenseError ? NextResponse.json({ error: e.message }, { status: e.status }) : (console.error("expenses", e), NextResponse.json({ error: "حدث خطأ، حاول مرة أخرى" }, { status: 500 }));

/** Rep: own expenses. Admin: everyone's, with filters. */
export async function GET(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams;
  const repId = user.role === "admin" ? sp.get("repId") || undefined : user.id;
  if (repId && !UUID_RE.test(repId)) return NextResponse.json({ error: "مندوب غير صحيح" }, { status: 400 });
  const from = sp.get("from") || undefined, to = sp.get("to") || undefined;
  if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) return NextResponse.json({ error: "تاريخ غير صحيح" }, { status: 400 });
  const categoryId = sp.get("categoryId") || undefined;
  if (categoryId && !UUID_RE.test(categoryId)) return NextResponse.json({ error: "بند غير صحيح" }, { status: 400 });
  try {
    const [items, cats, custody] = await Promise.all([listExpenses({ repId, status: sp.get("status") || undefined, from, to, categoryId }), categories(),
      user.role === "sales_rep" ? custodyAvailable(pool, user.id) : null]);
    return NextResponse.json({ expenses: items, categories: cats, capped: items.length >= EXPENSE_LIST_CAP ? EXPENSE_LIST_CAP : null, custody });
  } catch (e) { return err(e); }
}

/** Rep submits a new expense (receipts are uploaded right after to /api/expenses/:id/receipts). */
export async function POST(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (user.role !== "sales_rep") return NextResponse.json({ error: "تسجيل المصروفات للمناديب" }, { status: 403 });
  try {
    const body = await req.json().catch(() => null);
    // saved on the device with no connection and sent again: the first copy, never a second expense
    const clientKey = typeof body?.client_key === "string" && /^[\w-]{8,64}$/.test(body.client_key) ? body.client_key : null;
    if (clientKey) {
      const seen = await query<{ id: string }>("SELECT id FROM expenses WHERE rep_id=$1 AND client_key=$2", [user.id, clientKey]);
      if (seen.rows[0]) return NextResponse.json({ id: seen.rows[0].id, duplicate: true });
    }
    const x = parseExpense(body, await categories());
    if (x.doctor_id && !(await query("SELECT 1 FROM doctors WHERE id=$1", [x.doctor_id])).rowCount) throw new ExpenseError("الطبيب غير موجود");
    const id = await transaction(async c => {
      if (x.paid_from_custody) await checkCustodyFunds(c, user.id, x.amount);
      const r = await c.query(`INSERT INTO expenses(rep_id, category_id, expense_date, amount, vat_amount, merchant, description, doctor_id, paid_from_custody, client_key, destination_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [user.id, x.category_id, x.expense_date, x.amount, x.vat_amount, x.merchant, x.description, x.doctor_id, x.paid_from_custody, clientKey, x.destination_id]);
      return r.rows[0].id as string;
    });
    await notify({ kind: "expense_pending", to: { group: "admins" }, entity: { type: "expense", id }, message: `${user.name} سجّل مصروفًا بقيمة ${x.amount.toLocaleString("en-US")} ريال ويحتاج إلى اعتماد` });
    return NextResponse.json({ id }, { status: 201 });
  } catch (e) { return err(e); }
}
