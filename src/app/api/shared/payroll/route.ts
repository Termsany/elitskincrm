import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { payrollMonth } from "@/lib/hr";
import { sharedKeyOk } from "@/lib/shared-key";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;

/**
 * What a month's salary slips need from «الميدان», for «المالية» (which computes the slips; nothing is paid from here):
 * - per rep: the days of granted unpaid leave that fall in `month`, and the advance instalments due in it, each with the
 *   id of its request (lib/hr payrollMonth: the same days and instalments the owner sees on «الطلبات والإجازات»);
 * - expenses the company still owes the rep: approved, not yet marked reimbursed, not paid out of his cash custody,
 *   dated up to the end of `month`. An expense stays in this list until the owner marks it «صُرف» here, so «المالية»
 *   keeps each id it has paid and never pays it twice.
 * Amounts of leave are left to «المالية»: the wage it pays is its own, the days are ours. Read only.
 */
export async function GET(req: Request) {
  if (!sharedKeyOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const month = new URL(req.url).searchParams.get("month") || "";
  if (!MONTH.test(month)) return NextResponse.json({ error: "month required (YYYY-MM)" }, { status: 400 });
  const [lines, exp, people] = await Promise.all([
    payrollMonth(month),
    query<{ id: string; rep_id: string; date: string; category: string; amount: number; note: string }>(
      `SELECT e.id::text, e.rep_id::text, e.expense_date::text date, c.name category, e.amount::float8 amount, btrim(e.merchant || ' ' || e.description) note
       FROM expenses e JOIN expense_categories c ON c.id = e.category_id
       WHERE e.status = 'approved' AND NOT e.paid_from_custody AND e.expense_date < ($1 || '-01')::date + interval '1 month'
       ORDER BY e.expense_date, e.created_at`, [month]),
    query<{ id: string; name: string; email: string }>("SELECT id::text, name, email FROM users WHERE role = 'sales_rep'"),
  ]);
  const byRep = new Map<string, { rep_id: string; name: string; email: string; unpaid_days: number; leave: Array<{ id: string; days: number }>; advances: Array<{ id: string; label: string; amount: number }>; expenses: Array<{ id: string; date: string; category: string; amount: number; note: string }> }>();
  const who = new Map(people.rows.map(u => [u.id, u]));
  const row = (id: string) => {
    let r = byRep.get(id);
    if (!r) { const u = who.get(id); r = { rep_id: id, name: u?.name ?? "", email: u?.email ?? "", unpaid_days: 0, leave: [], advances: [], expenses: [] }; byRep.set(id, r); }
    return r;
  };
  for (const l of lines) {
    if (!l.unpaid_days && !l.advance) continue;
    const r = row(l.rep_id); r.unpaid_days = l.unpaid_days;
    for (const it of l.items) {
      if (it.kind === "leave") r.leave.push({ id: it.id, days: it.days ?? 0 }); else r.advances.push({ id: it.id, label: it.label, amount: it.amount });
    }
  }
  for (const e of exp.rows) row(e.rep_id).expenses.push({ id: e.id, date: e.date, category: e.category, amount: e.amount, note: e.note.slice(0, 200) });
  return NextResponse.json({ month, reps: [...byRep.values()].sort((a, b) => a.name.localeCompare(b.name, "ar")) }, { headers: { "Cache-Control": "no-store" } });
}
