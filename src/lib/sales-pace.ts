import { query } from "@/lib/db";
import { PACE_BEHIND_PCT, paceStatus } from "@/lib/pace-rules";
import { riyadhToday } from "@/lib/fmt";

/**
 * Day-by-day sales tracker for a month. For each active rep: target, actuals so far, expected end-of-month,
 * required per working day, status; plus a daily series and where the gap could come from
 * (clinics due to reorder, approved forecasts not yet invoiced, open visit orders, stopped clients).
 */

const SIGN = "(CASE WHEN fs.kind='return' THEN -1 ELSE fs.direction END)";
const r0 = (n: number) => Math.round(n || 0);
const daysInMonth = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
/** Riyadh work week Sun–Thu. */
export const isWork = (d: string) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return w !== 5 && w !== 6; };
const monthDays = (m: string) => Array.from({ length: daysInMonth(m) }, (_, i) => `${m}-${String(i + 1).padStart(2, "0")}`);
/** The last working day (Sun–Thu) before `d`: Sunday → Thursday. */
export const lastWorkDay = (d: string) => { let x = addD(d, -1); while (!isWork(x)) x = addD(x, -1); return x; };
const addD = (d: string, n: number) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

export type GapSource = { kind: "reorder" | "forecast" | "order" | "declining"; label: string; value: number; n: number };
export type PaceRep = {
  rep_id: string; name: string; target: number; actual: number; expected_today: number; projected: number; gap: number; pct: number | null;
  daily_avg: number; required_per_day: number; work_days: number; days_passed: number; days_left: number; leave_days: number; last_sale_day: string | null; idle_days: number;
  status: "good" | "warn" | "bad" | "none";
  daily: Array<{ day: string; v: number; work: boolean; leave: boolean }>;
  byProduct: Array<{ name: string; target: number; actual: number }>;
  sources: GapSource[];
  sources_total: number;
};
export type PaceOut = {
  today: string; month: string; days: number; work_days: number; days_passed: number; days_left: number;
  team: { target: number; actual: number; expected_today: number; projected: number; gap: number; pct: number | null; required_per_day: number; daily: number[] };
  reps: PaceRep[];
};

async function listReps(repId: string | null): Promise<Array<{ id: string; name: string }>> {
  return (await query<{ id: string; name: string }>(`SELECT id, name FROM users WHERE role='sales_rep' AND active ${repId ? "AND id=$1" : ""} ORDER BY name`, repId ? [repId] : [])).rows;
}

async function leaveDays(ids: string[], m1: string, mEnd: string): Promise<Map<string, Set<string>>> {
  const r = (await query<{ requester_id: string; s: string; e: string }>(
    `SELECT requester_id, start_date::text s, end_date::text e FROM service_requests
      WHERE kind='leave' AND status IN ('approved','completed','closed') AND requester_id = ANY($1::uuid[]) AND start_date <= $3::date AND end_date >= $2::date`,
    [ids, m1, mEnd],
  ).catch(() => ({ rows: [] }))).rows;
  const out = new Map<string, Set<string>>();
  for (const x of r) {
    const set = out.get(x.requester_id) || new Set<string>();
    for (let d = x.s > m1 ? x.s : m1; d <= (x.e < mEnd ? x.e : mEnd); d = addD(d, 1)) if (isWork(d)) set.add(d);
    out.set(x.requester_id, set);
  }
  return out;
}

/**
 * The one month-target rule (sales hub, pace, home, reports, score): a manual month override, else the month of the rep's
 * approved annual distribution, else 0 (no annual ÷ 12 guess). Targets live in rep_target_*; the month-plan shares of
 * «المالية» (fin_plans) do not override them. Returns month (YYYY-MM) → rep → amount, every rep and month present.
 */
export async function targetsByMonth(ids: string[], months: string[]): Promise<Map<string, Map<string, number>>> {
  const out = new Map(months.map(m => [m, new Map(ids.map(id => [id, 0]))]));
  if (!ids.length || !months.length) return out;
  const [dist, ovr] = await Promise.all([
    query<{ rep_id: string; month: string; amount: string }>(`SELECT v.rep_id, to_char(m.month,'YYYY-MM') AS month, m.amount FROM rep_target_versions v JOIN rep_target_months m ON m.version_id=v.id
      WHERE v.level='annual' AND v.status='approved' AND v.rep_id = ANY($1::uuid[]) AND to_char(m.month,'YYYY-MM') = ANY($2::text[])
        AND v.version=(SELECT max(version) FROM rep_target_versions x WHERE x.rep_id=v.rep_id AND x.year=v.year AND x.level='annual' AND x.status='approved')`, [ids, months]),
    query<{ rep_id: string; month: string; amount: string }>("SELECT rep_id, to_char(month,'YYYY-MM') AS month, amount FROM rep_target_overrides WHERE rep_id = ANY($1::uuid[]) AND to_char(month,'YYYY-MM') = ANY($2::text[])", [ids, months]),
  ]);
  for (const r of [...dist.rows, ...ovr.rows]) out.get(r.month)?.set(r.rep_id, Number(r.amount));
  return out;
}
/** One month of `targetsByMonth`: rep → amount. */
export async function monthTargets(ids: string[], month: string): Promise<Map<string, number>> {
  return (await targetsByMonth(ids, [month])).get(month)!;
}

/** Behind target: projected (by working days) under PACE_BEHIND_PCT of the month target, after the first 3 working days. */
export const paceBehind = (r: Pick<PaceRep, "target" | "pct" | "days_passed">) => r.target > 0 && r.pct !== null && r.pct < PACE_BEHIND_PCT && r.days_passed >= 3;

/** Sales credited to reps who are no longer active (frozen attribution keeps their rep_id), so team totals still include them. */
export async function formerRepSales(from: string, to: string): Promise<{ total: number; daily: Map<string, number> }> {
  const r = await query<{ day: string; v: string }>(`SELECT s.invoice_date::text AS day, sum(s.value) v FROM daftra_sales_v s JOIN users u ON u.id=s.rep_id
    WHERE NOT (u.active AND u.role='sales_rep') AND s.invoice_date BETWEEN $1::date AND $2::date GROUP BY 1`, [from, to]).catch(() => ({ rows: [] as Array<{ day: string; v: string }> }));
  const daily = new Map(r.rows.map(x => [x.day, Number(x.v)]));
  return { total: [...daily.values()].reduce((a, b) => a + b, 0), daily };
}

/** `sources: false` skips the "where the gap could come from" queries (for callers that only need the numbers). */
export async function salesPace(today: string, repId: string | null = null, opts: { sources?: boolean } = {}): Promise<PaceOut> {
  const withSources = opts.sources !== false;
  const none = Promise.resolve({ rows: [] as never[] });
  const month = today.slice(0, 7), m1 = `${month}-01`, mEnd = `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
  const reps = await listReps(repId);
  if (!reps.length) return { today, month, days: daysInMonth(month), work_days: 0, days_passed: 0, days_left: 0, team: { target: 0, actual: 0, expected_today: 0, projected: 0, gap: 0, pct: null, required_per_day: 0, daily: [] }, reps: [] };
  const ids = reps.map(r => r.id);
  const [monthMap, former, sales, daily, lastSale, byProduct, byProdTarget, reorderSales, forecasts, openOrders, declining] = await Promise.all([
    monthTargets(ids, month),
    repId ? Promise.resolve({ total: 0, daily: new Map<string, number>() }) : formerRepSales(m1, today),
    query<{ rep_id: string; v: string }>(`SELECT fs.rep_id, sum(${SIGN}*fs.quantity*fs.unit_price) v FROM daftra_sales_v fs
      WHERE fs.status='approved' AND fs.rep_id = ANY($1::uuid[]) AND fs.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1`, [ids, m1, today]),
    query<{ rep_id: string; day: string; v: string }>(`SELECT fs.rep_id, fs.invoice_date::text AS day, sum(${SIGN}*fs.quantity*fs.unit_price) v FROM daftra_sales_v fs
      WHERE fs.status='approved' AND fs.rep_id = ANY($1::uuid[]) AND fs.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1, 2`, [ids, m1, today]),
    query<{ rep_id: string; last: string }>(`SELECT fs.rep_id, max(fs.invoice_date)::text last FROM daftra_sales_v fs
      WHERE fs.status='approved' AND fs.rep_id = ANY($1::uuid[]) AND fs.invoice_date <= $2::date GROUP BY 1`, [ids, today]),
    query<{ rep_id: string; product: string; v: string }>(`SELECT fs.rep_id, COALESCE(p.name, fs.item) product, sum(${SIGN}*fs.quantity*fs.unit_price) v FROM daftra_sales_v fs LEFT JOIN products p ON p.id=fs.product_id
      WHERE fs.status='approved' AND fs.rep_id = ANY($1::uuid[]) AND fs.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1, 2 ORDER BY 3 DESC`, [ids, m1, today]),
    query<{ rep_id: string; product: string; amount: string }>(`SELECT tp.rep_id, p.name product, tp.amount FROM rep_target_products tp JOIN products p ON p.id=tp.product_id
      WHERE tp.rep_id = ANY($1::uuid[]) AND tp.period=$2`, [ids, month]).catch(() => ({ rows: [] })),
    !withSources ? none : query<{ rep_id: string; monthly_avg: string; n: number; clients: string }>(`
      WITH mine AS (SELECT l.rep_id, l.client_id, l.clinic_id FROM daftra_client_links l WHERE l.rep_id = ANY($1::uuid[])),
      ord AS (SELECT i.client_id, max(i.invoice_date) last_order, count(DISTINCT i.invoice_date) n,
                CASE WHEN count(DISTINCT i.invoice_date) >= 3 THEN (max(i.invoice_date) - min(i.invoice_date))::float8 / (count(DISTINCT i.invoice_date) - 1) END gap,
                sum(i.net) / GREATEST(1, (max(i.invoice_date) - min(i.invoice_date))/30.0) monthly_avg
              FROM daftra_invoices i WHERE i.payment_status<>3 AND i.invoice_date > $2::date - 365 GROUP BY 1),
      due AS (SELECT m.rep_id, m.client_id, c.name clinic_name, o.monthly_avg FROM mine m JOIN ord o ON o.client_id=m.client_id LEFT JOIN clinics c ON c.id=m.clinic_id
              WHERE o.last_order IS NOT NULL AND o.gap IS NOT NULL AND o.last_order + ceil(o.gap)::int <= $3::date + 10 AND o.last_order + ceil(o.gap)::int >= $3::date - 14)
      SELECT rep_id, sum(monthly_avg)::text monthly_avg, count(*)::int n, string_agg(DISTINCT COALESCE(clinic_name,''), '|') clients FROM due GROUP BY rep_id`, [ids, m1, today]).catch(() => ({ rows: [] })),
    !withSources ? none : query<{ rep_id: string; v: string; n: number }>(`SELECT v.rep_id, sum(l.quantity * COALESCE(l.unit_price, 0))::text v, count(DISTINCT v.id)::int n
      FROM forecast_versions v JOIN forecast_lines l ON l.version_id=v.id
      WHERE v.status='approved' AND v.month=$2::date AND v.rep_id = ANY($1::uuid[])
        AND v.version=(SELECT max(version) FROM forecast_versions x WHERE x.rep_id=v.rep_id AND x.month=v.month AND x.status='approved')
      GROUP BY 1`, [ids, m1]).catch(() => ({ rows: [] })),
    !withSources ? none : query<{ rep_id: string; v: string; n: number }>(`SELECT v.sales_rep_id rep_id, sum(vi.quantity * COALESCE(p.unit_price, 0))::text v, count(DISTINCT vi.id)::int n
      FROM visit_items vi JOIN visits v ON v.id=vi.visit_id LEFT JOIN products p ON p.id=vi.product_id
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
  const leaves = await leaveDays(ids, m1, mEnd);

  const days = monthDays(month);
  const dayPassed = days.filter(d => d <= today);
  const dailyByRep = new Map<string, Map<string, number>>();
  for (const r of daily.rows) { const m = dailyByRep.get(r.rep_id) || new Map<string, number>(); m.set(r.day, Number(r.v)); dailyByRep.set(r.rep_id, m); }
  const repProducts = new Map<string, Map<string, number>>();
  for (const r of byProduct.rows) { const m = repProducts.get(r.rep_id) || new Map<string, number>(); m.set(r.product, Number(r.v)); repProducts.set(r.rep_id, m); }
  const repTargProd = new Map<string, Map<string, number>>();
  for (const r of byProdTarget.rows) { const m = repTargProd.get(r.rep_id) || new Map<string, number>(); m.set(r.product, Number(r.amount)); repTargProd.set(r.rep_id, m); }
  const reorderMap = new Map(reorderSales.rows.map(r => [r.rep_id, { v: Number(r.monthly_avg), n: r.n }]));
  const fcMap = new Map(forecasts.rows.map(r => [r.rep_id, { v: Number(r.v), n: r.n }]));
  const orderMap = new Map(openOrders.rows.map(r => [r.rep_id, { v: Number(r.v), n: r.n }]));
  const declMap = new Map(declining.rows.map(r => [r.rep_id, { v: Number(r.v), n: r.n }]));

  const repsOut: PaceRep[] = reps.map(r => {
    const target = monthMap.get(r.id) || 0;
    const actual = salesMap.get(r.id) || 0;
    const leaveSet = leaves.get(r.id) || new Set<string>();
    const workDays = days.filter(d => isWork(d) && !leaveSet.has(d));
    const workPassed = workDays.filter(d => d <= today);
    const workLeft = workDays.filter(d => d > today);
    const dailyAvg = workPassed.length ? actual / workPassed.length : 0;
    const expectedToday = workDays.length ? target * workPassed.length / workDays.length : 0;
    const projected = workDays.length ? dailyAvg * workDays.length : 0;
    const gap = Math.max(0, target - projected);
    const required = workLeft.length ? Math.max(0, (target - actual) / workLeft.length) : 0;
    const pct = target > 0 ? Math.round(projected / target * 100) : null;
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
    if (fc && fc.v > 0) sources.push({ kind: "forecast", label: "توقعات معتمدة لم تُفوتَر", value: r0(fc.v), n: fc.n });
    if (ord && ord.v > 0) sources.push({ kind: "order", label: "طلبات زيارات بانتظار الاعتماد", value: r0(ord.v), n: ord.n });
    if (dec && dec.v > 0) sources.push({ kind: "declining", label: "عيادات توقفت أو انخفضت طلباتها", value: r0(dec.v), n: dec.n });
    const sources_total = sources.reduce((a, s) => a + s.value, 0);
    const status: PaceRep["status"] = target === 0 ? "none" : paceStatus(pct);
    return { rep_id: r.id, name: r.name, target: r0(target), actual: r0(actual), expected_today: r0(expectedToday), projected: r0(projected), gap: r0(gap), pct,
      daily_avg: r0(dailyAvg), required_per_day: r0(required), work_days: workDays.length, days_passed: workPassed.length, days_left: workLeft.length, leave_days: leaveSet.size, last_sale_day: last, idle_days: idleDays,
      status, daily: dailyOut, byProduct: byProductOut, sources, sources_total };
  }).sort((a, b) => { const o = { bad: 0, warn: 1, none: 2, good: 3 }; return o[a.status] - o[b.status] || (a.pct ?? 999) - (b.pct ?? 999); });

  const totTarget = repsOut.reduce((a, r) => a + r.target, 0);
  // the team includes reps deactivated this month (their sales stay credited to them)
  const totActual = repsOut.reduce((a, r) => a + r.actual, 0) + former.total;
  const totWork = Math.max(...repsOut.map(r => r.work_days), days.filter(isWork).length);
  const totPassed = Math.max(...repsOut.map(r => r.days_passed), dayPassed.filter(isWork).length);
  const totLeft = Math.max(1, totWork - totPassed);
  const totExpected = totWork ? totTarget * totPassed / totWork : 0;
  const totProj = totPassed ? totActual / totPassed * totWork : 0;
  const teamDaily = days.map(d => repsOut.reduce((a, r) => a + (r.daily.find(x => x.day === d)?.v || 0), 0) + Math.round(former.daily.get(d) || 0));
  return {
    today, month, days: days.length, work_days: totWork, days_passed: totPassed, days_left: totLeft,
    team: { target: r0(totTarget), actual: r0(totActual), expected_today: r0(totExpected), projected: r0(totProj), gap: Math.max(0, r0(totTarget - totProj)), pct: totTarget ? Math.round(totProj / totTarget * 100) : null,
      required_per_day: Math.max(0, r0((totTarget - totActual) / totLeft)), daily: teamDaily },
    reps: repsOut,
  };
}
