import { query } from "@/lib/db";
import { activeReps } from "@/lib/reps";
import { PACE_BEHIND_PCT, paceFigures, paceStatus } from "@/lib/pace-rules";
import { house } from "@/lib/house";
import { daysInMonth, isWork, lastWorkDay, leaveDays, monthTargets, ownersByMonth, productList, yearPlans } from "@/lib/targets";

/**
 * Day-by-day sales tracker for a month. For each active rep: target (lib/targets), actuals so far, expected end-of-month,
 * required per working day, status; plus a daily series and where the gap could come from
 * (clinics due to reorder, clinics of his split still short this month, open visit orders, stopped clients).
 *
 * One formula for the rep and the team (pace-rules.paceFigures), on unrounded money; figures are rounded once, for display.
 * - Sales are daftra_sales_v.value, the figure /sales shows (lib/targets): net of VAT, a refunded part of an invoice
 *   already taken out by the view, a cancelled or fully refunded invoice not counted.
 * - A rep's working days are Sun–Thu minus his approved leave; the team's are the calendar's Sun–Thu (one rep's leave
 *   does not shorten the team's month).
 * - After the month's last working day `days_left` is 0 and `required_per_day` is 0 (not applicable); the shortfall is `remaining`.
 * - The team target is the active reps' targets. The team's sales also include what was sold this month by reps
 *   deactivated since (their sales stay credited to them) — that part is shown apart as `former_actual`.
 */

const SIGN = "(CASE WHEN fs.kind='return' THEN -1 ELSE fs.direction END)";
const r0 = (n: number) => Math.round(n || 0);
const monthDays = (m: string) => Array.from({ length: daysInMonth(m) }, (_, i) => `${m}-${String(i + 1).padStart(2, "0")}`);
export { isWork, lastWorkDay };

type GapSource = { kind: "reorder" | "split" | "order" | "declining"; label: string; value: number; n: number };
export type PaceRep = {
  rep_id: string; name: string; target: number; actual: number; expected_today: number; projected: number; gap: number; pct: number | null;
  /** target − actual, never negative: what is still missing, also after the last working day */
  remaining: number;
  daily_avg: number; required_per_day: number; work_days: number; days_passed: number; days_left: number; leave_days: number; last_sale_day: string | null; idle_days: number;
  status: "good" | "warn" | "bad" | "none";
  daily: Array<{ day: string; v: number; work: boolean; leave: boolean }>;
  byProduct: Array<{ name: string; target: number; actual: number }>;
  sources: GapSource[];
  sources_total: number;
};
export type PaceOut = {
  today: string; month: string; days: number; work_days: number; days_passed: number; days_left: number;
  team: { target: number; actual: number; expected_today: number; projected: number; gap: number; pct: number | null; required_per_day: number; remaining: number; former_actual: number; daily: number[] };
  reps: PaceRep[];
};

async function listReps(repId: string | null): Promise<Array<{ id: string; name: string }>> {
  return activeReps(repId);
}

/** Each rep's month target per product name (money), from lib/targets. */
async function productTargets(ids: string[], month: string): Promise<Map<string, Map<string, number>>> {
  const products = await productList(), ownerOf = await ownersByMonth(products);
  const plans = await yearPlans(Number(month.slice(0, 4)), products);
  const out = new Map<string, Map<string, number>>();
  for (const p of products) {
    // the rep who owned the product in that month, as lib/targets counts his month target
    const rep = ownerOf(p, month), amount = plans.get(p.id)!.months.find(c => c.month === month)?.amount ?? 0;
    if (!rep || !ids.includes(rep) || !amount) continue;
    const m = out.get(rep) || new Map<string, number>(); m.set(p.name, amount); out.set(rep, m);
  }
  return out;
}

/** Behind target: projected (by working days) under PACE_BEHIND_PCT of the month target, after the first 3 working days. */
export const paceBehind = (r: Pick<PaceRep, "target" | "pct" | "days_passed">) => r.target > 0 && r.pct !== null && r.pct < PACE_BEHIND_PCT && r.days_passed >= 3;

export type Former = { total: number; house: number; daily: Map<string, number> };
/** Sales credited to nobody active: reps who left (frozen attribution keeps their rep_id) and the eliteSkin line (`house`, part of `total`), so team totals still include them. */
export async function formerRepSales(from: string, to: string): Promise<Former> {
  const r = await query<{ day: string; v: string; h: string | null }>(`SELECT s.invoice_date::text AS day, sum(s.value) v, sum(s.value) FILTER (WHERE u.house) h FROM daftra_sales_v s JOIN users u ON u.id=s.rep_id
    WHERE NOT (u.active AND u.role='sales_rep') AND s.invoice_date BETWEEN $1::date AND $2::date GROUP BY 1`, [from, to]).catch(() => ({ rows: [] as Array<{ day: string; v: string; h: string | null }> }));
  const daily = new Map(r.rows.map(x => [x.day, Number(x.v)]));
  return { total: [...daily.values()].reduce((a, b) => a + b, 0), house: r.rows.reduce((a, x) => a + Number(x.h ?? 0), 0), daily };
}

/** `sources: false` skips the "where the gap could come from" queries (for callers that only need the numbers). */
export async function salesPace(today: string, repId: string | null = null, opts: { sources?: boolean } = {}): Promise<PaceOut> {
  const withSources = opts.sources !== false;
  const none = Promise.resolve({ rows: [] as never[] });
  const month = today.slice(0, 7), m1 = `${month}-01`, mEnd = `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
  const reps = await listReps(repId);
  if (!reps.length) return { today, month, days: daysInMonth(month), work_days: 0, days_passed: 0, days_left: 0, team: { target: 0, actual: 0, expected_today: 0, projected: 0, gap: 0, pct: null, required_per_day: 0, remaining: 0, former_actual: 0, daily: [] }, reps: [] };
  const ids = reps.map(r => r.id);
  const [monthMap, former, sales, daily, lastSale, byProduct, byProdTarget, reorderSales, forecasts, openOrders, declining] = await Promise.all([
    monthTargets(ids, month),
    repId ? Promise.resolve({ total: 0, house: 0, daily: new Map<string, number>() }) : formerRepSales(m1, today),
    query<{ rep_id: string; v: string }>(`SELECT fs.rep_id, sum(${SIGN}*fs.value) v FROM daftra_sales_v fs
      WHERE fs.status='approved' AND fs.rep_id = ANY($1::uuid[]) AND fs.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1`, [ids, m1, today]),
    query<{ rep_id: string; day: string; v: string }>(`SELECT fs.rep_id, fs.invoice_date::text AS day, sum(${SIGN}*fs.value) v FROM daftra_sales_v fs
      WHERE fs.status='approved' AND fs.rep_id = ANY($1::uuid[]) AND fs.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1, 2`, [ids, m1, today]),
    query<{ rep_id: string; last: string }>(`SELECT fs.rep_id, max(fs.invoice_date)::text last FROM daftra_sales_v fs
      WHERE fs.status='approved' AND fs.rep_id = ANY($1::uuid[]) AND fs.invoice_date <= $2::date GROUP BY 1`, [ids, today]),
    query<{ rep_id: string; product: string; v: string }>(`SELECT fs.rep_id, COALESCE(p.name, fs.item) product, sum(${SIGN}*fs.value) v FROM daftra_sales_v fs LEFT JOIN products p ON p.id=fs.product_id
      WHERE fs.status='approved' AND fs.rep_id = ANY($1::uuid[]) AND fs.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1, 2 ORDER BY 3 DESC`, [ids, m1, today]),
    productTargets(ids, month),
    !withSources ? none : query<{ rep_id: string; monthly_avg: string; n: number; clients: string }>(`
      WITH mine AS (SELECT l.rep_id, l.client_id, l.clinic_id FROM daftra_client_links l WHERE l.rep_id = ANY($1::uuid[])),
      ord AS (SELECT i.client_id, max(i.invoice_date) last_order, count(DISTINCT i.invoice_date) n,
                CASE WHEN count(DISTINCT i.invoice_date) >= 3 THEN (max(i.invoice_date) - min(i.invoice_date))::float8 / (count(DISTINCT i.invoice_date) - 1) END gap,
                sum(i.net) / GREATEST(1, (max(i.invoice_date) - min(i.invoice_date))/30.0) monthly_avg
              FROM daftra_invoices i WHERE i.payment_status<>3 AND i.invoice_date > $2::date - 365 GROUP BY 1),
      due AS (SELECT m.rep_id, m.client_id, c.name clinic_name, o.monthly_avg FROM mine m JOIN ord o ON o.client_id=m.client_id LEFT JOIN clinics c ON c.id=m.clinic_id
              WHERE o.last_order IS NOT NULL AND o.gap IS NOT NULL AND o.last_order + ceil(o.gap)::int <= $3::date + 10 AND o.last_order + ceil(o.gap)::int >= $3::date - 14)
      SELECT rep_id, sum(monthly_avg)::text monthly_avg, count(*)::int n, string_agg(DISTINCT COALESCE(clinic_name,''), '|') clients FROM due GROUP BY rep_id`, [ids, m1, today]).catch(() => ({ rows: [] })),
    // his clinic split for the month still short of its target (money at the Daftra price)
    !withSources ? none : query<{ rep_id: string; v: string; n: number }>(`
      WITH t AS (SELECT p.rep_id, t.clinic_id, t.product_id,
                   CASE WHEN t.basis='amount' THEN t.value ELSE t.value * NULLIF(dp.list_price, 0) END AS amount
                 FROM sales_target_clinics t JOIN products p ON p.id=t.product_id LEFT JOIN daftra_products dp ON dp.id=p.daftra_product_id
                 WHERE t.month=$2::date AND p.rep_id = ANY($1::uuid[])),
      s AS (SELECT clinic_id, product_id, sum(value) v FROM daftra_sales_v WHERE invoice_date BETWEEN $2::date AND $3::date GROUP BY 1,2),
      g AS (SELECT t.rep_id, GREATEST(0, COALESCE(t.amount, 0) - COALESCE(s.v, 0)) left_over FROM t LEFT JOIN s ON s.clinic_id=t.clinic_id AND s.product_id=t.product_id)
      SELECT rep_id, sum(left_over)::text v, count(*) FILTER (WHERE left_over > 0)::int n FROM g GROUP BY 1`, [ids, m1, today]).catch(() => ({ rows: [] })),
    !withSources ? none : query<{ rep_id: string; v: string; n: number }>(`SELECT v.sales_rep_id rep_id, sum(vi.quantity * COALESCE(NULLIF(dp.list_price, 0), 0))::text v, count(DISTINCT vi.id)::int n
      FROM visit_items vi JOIN visits v ON v.id=vi.visit_id LEFT JOIN products p ON p.id=vi.product_id LEFT JOIN daftra_products dp ON dp.id=p.daftra_product_id
      WHERE vi.kind='order' AND vi.approval_status='pending' AND v.sales_rep_id = ANY($1::uuid[]) AND v.visited_at > $2::date - interval '30 days'
      GROUP BY 1`, [ids, today]).catch(() => ({ rows: [] })),
    !withSources ? none : query<{ rep_id: string; v: string; n: number }>(`
      WITH mine AS (SELECT l.rep_id, l.client_id FROM daftra_client_links l WHERE l.rep_id = ANY($1::uuid[])),
      recent AS (SELECT m.rep_id, m.client_id, max(i.invoice_date) last, sum(i.net) / GREATEST(1, (max(i.invoice_date)-min(i.invoice_date))/30.0) monthly_avg,
                   count(DISTINCT i.invoice_date) n
                 FROM mine m JOIN daftra_invoices i ON i.client_id=m.client_id WHERE i.payment_status<>3 AND i.invoice_date > $2::date - 365 GROUP BY 1,2)
      SELECT rep_id, sum(monthly_avg)::text v, count(*)::int n FROM recent WHERE n >= 2 AND last < $2::date - 45 GROUP BY 1`, [ids, today]).catch(() => ({ rows: [] })),
  ]);
  const salesMap = new Map(sales.rows.map(r => [r.rep_id, Number(r.v)]));
  const lastSaleMap = new Map(lastSale.rows.map(r => [r.rep_id, r.last]));
  const line = repId ? null : await house(), houseTarget = line ? (await monthTargets([line.id], month)).get(line.id) ?? 0 : 0;
  const leaves = await leaveDays(ids, m1, mEnd);

  const days = monthDays(month);
  const dayPassed = days.filter(d => d <= today);
  const dailyByRep = new Map<string, Map<string, number>>();
  for (const r of daily.rows) { const m = dailyByRep.get(r.rep_id) || new Map<string, number>(); m.set(r.day, Number(r.v)); dailyByRep.set(r.rep_id, m); }
  const repProducts = new Map<string, Map<string, number>>();
  for (const r of byProduct.rows) { const m = repProducts.get(r.rep_id) || new Map<string, number>(); m.set(r.product, Number(r.v)); repProducts.set(r.rep_id, m); }
  const repTargProd = byProdTarget;
  const reorderMap = new Map(reorderSales.rows.map(r => [r.rep_id, { v: Number(r.monthly_avg), n: r.n }]));
  const fcMap = new Map(forecasts.rows.map(r => [r.rep_id, { v: Number(r.v), n: r.n }]));
  const orderMap = new Map(openOrders.rows.map(r => [r.rep_id, { v: Number(r.v), n: r.n }]));
  const declMap = new Map(declining.rows.map(r => [r.rep_id, { v: Number(r.v), n: r.n }]));

  const raw = new Map<string, { target: number; actual: number }>();
  const repsOut: PaceRep[] = reps.map(r => {
    const target = monthMap.get(r.id) || 0;
    const actual = salesMap.get(r.id) || 0;
    const leaveSet = leaves.get(r.id) || new Set<string>();
    const workDays = days.filter(d => isWork(d) && !leaveSet.has(d));
    const workPassed = workDays.filter(d => d <= today);
    const f = paceFigures(target, actual, workDays.length, workPassed.length);
    const { pct } = f;
    raw.set(r.id, { target, actual });
    const dailyMap = dailyByRep.get(r.id) || new Map<string, number>();
    const dailyOut = days.map(d => ({ day: d, v: Math.round(dailyMap.get(d) || 0), work: isWork(d), leave: leaveSet.has(d) }));
    const last = lastSaleMap.get(r.id) || null;
    const idleDays = last && last < today ? workDays.filter(d => d > last && d <= today).length : (actual === 0 ? workPassed.length : 0);
    const prodActual = repProducts.get(r.id) || new Map<string, number>();
    const prodTarget = repTargProd.get(r.id) || new Map<string, number>();
    const allProducts = new Set([...prodActual.keys(), ...prodTarget.keys()]);
    const byProductOut = [...allProducts].map(n => ({ name: n, target: r0(prodTarget.get(n) || 0), actual: r0(prodActual.get(n) || 0) })).sort((a, b) => (b.target || b.actual) - (a.target || a.actual));
    const reo = reorderMap.get(r.id), fc = fcMap.get(r.id), ord = orderMap.get(r.id), dec = declMap.get(r.id);
    const sources: GapSource[] = [];
    if (reo && reo.v > 0) sources.push({ kind: "reorder", label: "عيادات حان موعد طلبها", value: r0(reo.v), n: reo.n });
    if (fc && fc.v > 0) sources.push({ kind: "split", label: "عيادات في توزيعك لم تكتمل مبيعاتها", value: r0(fc.v), n: fc.n });
    if (ord && ord.v > 0) sources.push({ kind: "order", label: "طلبات زيارات بانتظار الاعتماد", value: r0(ord.v), n: ord.n });
    if (dec && dec.v > 0) sources.push({ kind: "declining", label: "عيادات توقفت أو انخفضت طلباتها", value: r0(dec.v), n: dec.n });
    const sources_total = sources.reduce((a, s) => a + s.value, 0);
    const status: PaceRep["status"] = target === 0 ? "none" : paceStatus(pct);
    return { rep_id: r.id, name: r.name, target: r0(target), actual: r0(actual), expected_today: r0(f.expected_today), projected: r0(f.projected), gap: r0(f.gap), pct, remaining: r0(f.remaining),
      daily_avg: r0(f.daily_avg), required_per_day: r0(f.required_per_day), work_days: workDays.length, days_passed: workPassed.length, days_left: f.days_left, leave_days: leaveSet.size, last_sale_day: last, idle_days: idleDays,
      status, daily: dailyOut, byProduct: byProductOut, sources, sources_total };
  }).sort((a, b) => { const o = { bad: 0, warn: 1, none: 2, good: 3 }; return o[a.status] - o[b.status] || (a.pct ?? 999) - (b.pct ?? 999); });

  // the team: money summed before it is rounded, over the calendar's working days
  // and the eliteSkin line: its products' target, and its sales (in `former`)
  const totTarget = [...raw.values()].reduce((a, r) => a + r.target, 0) + houseTarget;
  // the team includes reps deactivated this month (their sales stay credited to them)
  const totActual = [...raw.values()].reduce((a, r) => a + r.actual, 0) + former.total;
  const totWork = days.filter(isWork).length, totPassed = dayPassed.filter(isWork).length;
  const t = paceFigures(totTarget, totActual, totWork, totPassed);
  const teamDaily = days.map(d => Math.round(ids.reduce((a, id) => a + (dailyByRep.get(id)?.get(d) || 0), 0) + (former.daily.get(d) || 0)));
  return {
    today, month, days: days.length, work_days: totWork, days_passed: totPassed, days_left: t.days_left,
    team: { target: r0(totTarget), actual: r0(totActual), expected_today: r0(t.expected_today), projected: r0(t.projected), gap: r0(t.gap), pct: t.pct,
      required_per_day: r0(t.required_per_day), remaining: r0(t.remaining), former_actual: r0(former.total - former.house), daily: teamDaily },
    reps: repsOut,
  };
}
