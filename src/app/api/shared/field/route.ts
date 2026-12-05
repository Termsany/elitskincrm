import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { sharedKeyOk } from "@/lib/shared-key";
import { riyadhToday } from "@/lib/fmt";
import { countedExpenseSql } from "@/lib/expense-rules";
import { annualByRep, monthTargets } from "@/lib/targets";

const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });

export async function GET(req: Request) {
  if (!sharedKeyOk(req)) return forbid();

  const today = riyadhToday();
  const year = Number(today.slice(0, 4));
  const month = today.slice(0, 7);

  const [followups, samples, expenses, targets] = await Promise.all([
    query<{
      client_id: string; result: string; promise_date: string | null;
      promise_amount: number | null; note: string; created_at: string;
      rep_name: string;
    }>(`SELECT f.client_id, f.result, f.promise_date::text,
        f.amount::float8 promise_amount, f.note, f.created_at, u.name rep_name
      FROM collection_followups f JOIN users u ON u.id=f.rep_id
      WHERE f.created_at > now() - interval '90 days'
      ORDER BY f.created_at DESC LIMIT 500`),

    query<{
      product_name: string; doctor_name: string; clinic_name: string;
      rep_name: string; quantity: number; visited_at: string;
    }>(`SELECT p.name product_name, d.name doctor_name,
        COALESCE(c.name, d.clinic_name) clinic_name, u.name rep_name,
        vi.quantity::int, (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text visited_at
      FROM visit_items vi
      JOIN visits v ON v.id=vi.visit_id
      JOIN doctors d ON d.id=v.doctor_id
      LEFT JOIN clinics c ON c.id=d.clinic_id
      JOIN users u ON u.id=v.sales_rep_id
      LEFT JOIN products p ON p.id=vi.product_id
      WHERE vi.kind='sample'
        AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date >= ($1||'-01')::date
        AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date < ($1||'-01')::date + interval '1 month'
      ORDER BY v.visited_at DESC LIMIT 500`, [month]),

    query<{
      rep_name: string; category: string; amount: number;
      expense_date: string; merchant: string; description: string;
    }>(`SELECT u.name rep_name, cat.name category,
        e.amount::float8, e.expense_date::text, e.merchant, e.description
      FROM expenses e
      JOIN users u ON u.id=e.rep_id
      JOIN expense_categories cat ON cat.id=e.category_id
      WHERE ${countedExpenseSql("e")}
        AND e.expense_date >= ($1||'-01')::date AND e.expense_date < ($1||'-01')::date + interval '1 month'
      ORDER BY e.expense_date DESC LIMIT 300`, [month]),

    // targets from lib/targets (the sum of each rep's products), sales from Daftra
    (async () => {
      const reps = (await query<{ id: string; rep_name: string; month_actual: number }>(`SELECT u.id, u.name rep_name,
          COALESCE((SELECT sum(fs.value) FROM daftra_sales_v fs WHERE fs.rep_id=u.id AND to_char(fs.month,'YYYY-MM')=$1),0)::float8 month_actual
        FROM users u WHERE u.role='sales_rep' AND u.active ORDER BY u.name`, [month])).rows;
      const ids = reps.map(r => r.id);
      const [annual, monthT] = await Promise.all([annualByRep(year, ids), monthTargets(ids, month)]);
      return { rows: reps.map(r => ({ rep_name: r.rep_name, annual: annual.get(r.id)?.amount ?? 0, month_target: monthT.get(r.id) ?? 0, month_actual: r.month_actual })) };
    })(),
  ]);

  return NextResponse.json({
    today, month,
    followups: followups.rows,
    samples: samples.rows,
    expenses: { month, rows: expenses.rows, total: expenses.rows.reduce((s, r) => s + r.amount, 0) },
    targets: targets.rows,
  });
}
