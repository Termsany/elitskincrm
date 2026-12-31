import { pct } from "@/lib/fmt";
import { query } from "@/lib/db";
import { repScores } from "@/lib/rep-score";
import { PART_AR } from "@/lib/rep-score-core";
import { addDays, weekStartOf } from "@/lib/plan-week-core";
import { isDone, monthDays, planAdherence, visitCounts, workDays } from "@/lib/rep-metrics";
import { countedExpenseSql } from "@/lib/expense-rules";

/**
 * One row per rep for «المناديب», the rep profile and the ranking report: today, this week, the month's score and sales,
 * all by the definitions in rep-metrics. Expenses and the sales they returned are left out for the sales manager.
 */
export async function repBoard(today: string, opts: { manager: boolean; month?: string; repId?: string; active?: boolean }) {
  const month = opts.month || today.slice(0, 7), m1 = `${month}-01`, current = month === today.slice(0, 7);
  const end = current ? today : `${month}-${String(monthDays(month)).padStart(2, "0")}`;
  const where = ["u.role='sales_rep'", "NOT u.house"], vals: unknown[] = [];
  if (opts.repId) { vals.push(opts.repId); where.push(`u.id=$${vals.length}::uuid`); }
  if (opts.active) where.push("u.active");
  const reps = (await query<{ id: string; name: string; email: string; job_title: string; active: boolean; moved: boolean; last_login_at: string | null; product: string | null; last_visit: string | null; pending: number }>(`
    SELECT u.id::text id, u.name, u.email, COALESCE(u.job_title,'') job_title, u.active, u.sales_to IS NOT NULL moved, u.last_login_at, (SELECT string_agg(p.name, ' · ' ORDER BY p.sort_order, p.name) FROM products p WHERE p.rep_id=u.id AND p.active) product,
      (SELECT max((v.visited_at AT TIME ZONE 'Asia/Riyadh')::date)::text FROM visits v WHERE v.sales_rep_id=u.id AND ${isDone()}) last_visit,
      ((SELECT count(*) FROM plans pl WHERE pl.user_id=u.id AND pl.status='pending') + (SELECT count(*) FROM plan_edit_requests r JOIN plans pl ON pl.id=r.plan_id WHERE pl.user_id=u.id AND r.status='pending'))::int pending
    FROM users u WHERE ${where.join(" AND ")} ORDER BY u.active DESC, u.name`, vals)).rows;
  const ids = reps.map(r => r.id);
  if (!ids.length) return { month, rows: [] };
  const week = weekStartOf(today);
  const [scores, day, wk, todayVisits, work, samples, expenses] = await Promise.all([
    repScores(month, today, opts.repId),
    planAdherence(today, today, ids), planAdherence(week, addDays(week, 6), ids),
    visitCounts(ids, today, today), workDays(ids, today, today),
    query<{ rep_id: string; units: number }>(`SELECT v.sales_rep_id::text rep_id, COALESCE(sum(vi.quantity),0)::int units FROM visit_items vi JOIN visits v ON v.id=vi.visit_id
      WHERE vi.kind='sample' AND v.sales_rep_id = ANY($1::uuid[]) AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $2::date AND $3::date GROUP BY 1`, [ids, m1, end]),
    opts.manager ? Promise.resolve(null) : query<{ rep_id: string; amount: number }>(`SELECT rep_id::text rep_id, COALESCE(sum(amount),0)::float8 amount FROM expenses
      WHERE ${countedExpenseSql("expenses")} AND expense_date BETWEEN $2::date AND $3::date AND rep_id = ANY($1::uuid[]) GROUP BY 1`, [ids, m1, end]),
  ]);
  const rows = reps.map(r => {
    const s = scores.rows.find(x => x.rep_id === r.id), t = day.find(x => x.rep_id === r.id), w = wk.find(x => x.rep_id === r.id);
    const doneToday = todayVisits.find(x => x.rep_id === r.id)?.done || 0;
    const status = !r.active ? "stopped" : doneToday ? "active" : work.find(x => x.rep_id === r.id)?.idle ? "idle" : "off";
    const raw = s?.raw;
    const sales = Math.round(raw?.mtd || 0), target = Math.round(raw?.target || 0);
    const spent = expenses ? Math.round(expenses.rows.find(x => x.rep_id === r.id)?.amount || 0) : null;
    return {
      ...r, status, doneToday,
      today: { planned: t?.planned || 0, done: t?.done || 0, pct: pct(t?.done || 0, t?.planned || 0) },
      week: { planned: w?.planned || 0, done: w?.done || 0, pct: pct(w?.done || 0, w?.planned || 0) },
      score: s?.score ?? null, prev: s?.prev ?? null, weakest: s?.lift ? PART_AR[s.lift] : null,
      parts: s?.parts || null, raw: raw || null,
      visits: raw?.completed || 0, plan: pct(raw?.planDone || 0, raw?.planned || 0), a: raw ? { done: raw.aCovered, need: Math.round(raw.aRequired) } : null,
      quality: s?.parts.quality === null || !s ? null : Math.round(s.parts.quality * 100),
      sales, target, salesPct: pct(sales, target), samples: samples.rows.find(x => x.rep_id === r.id)?.units || 0,
      ...(spent === null ? {} : { expenses: spent, returns: spent > 0 ? Math.round(sales / spent * 10) / 10 : null }),
    };
  });
  return { month, rows };
}
export type RepRow = Awaited<ReturnType<typeof repBoard>>["rows"][number];
