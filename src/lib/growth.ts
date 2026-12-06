import { query } from "@/lib/db";
import { monthEnd } from "@/lib/targets-core";
import {
  breakdown, change, growthPeriods, lyCovered, monthlyTrend, total, factsFrom, yearBefore,
  type Fact, type GrowthPeriod, type PeriodKey,
} from "@/lib/growth-core";
import { concentration, movement, movementReliable, purchaseDays, type Purchases } from "@/lib/customer-movement";

/**
 * Growth against last year and customer movement (rules in lib/growth-core and lib/customer-movement).
 * One source: daftra_sales_v (net of refunds, excl. VAT; each line credited to the product's owner rep, frozen rows
 * win for closed months). Read by «النمو» on the sales page and by the monthly executive report.
 */

/** The first month Daftra data covers (the month of the first invoice), as its first day; null with no data. */
export async function dataStart(): Promise<string | null> {
  const r = await query<{ d: string | null }>("SELECT to_char(date_trunc('month', min(invoice_date)), 'YYYY-MM-DD') d FROM daftra_invoices");
  return r.rows[0]?.d ?? null;
}

/** Daily sales by product, rep and city (clinics.city) between two days; '' stands for none. */
export async function salesFacts(from: string, to: string): Promise<Fact[]> {
  const r = await query<Fact>(`SELECT s.invoice_date::text AS day, COALESCE(s.product_id::text, '') product, COALESCE(s.rep_id::text, '') rep,
      COALESCE(NULLIF(btrim(c.city), ''), '') city, sum(s.value)::float8 v
    FROM daftra_sales_v s LEFT JOIN clinics c ON c.id = s.clinic_id
    WHERE s.invoice_date BETWEEN $1::date AND $2::date GROUP BY 1, 2, 3, 4`, [from, to]);
  return r.rows.map(x => ({ ...x, v: Number(x.v) }));
}

/** Display names of the breakdown keys (products and reps, former reps included). */
async function names() {
  const [p, u] = await Promise.all([
    query<{ id: string; name: string }>("SELECT id::text id, name FROM products"),
    query<{ id: string; name: string; active: boolean }>("SELECT id::text id, name, (active AND role='sales_rep') active FROM users WHERE role='sales_rep'"),
  ]);
  const product = new Map(p.rows.map(x => [x.id, x.name])), rep = new Map(u.rows.map(x => [x.id, x]));
  return {
    product: (k: string) => k ? product.get(k) ?? "—" : "غير مربوط بمنتج",
    rep: (k: string) => !k ? "بلا مندوب" : rep.get(k) ? `${rep.get(k)!.name}${rep.get(k)!.active ? "" : " (سابق)"}` : "—",
    city: (k: string) => k || "بلا مدينة",
  };
}
export type Names = Awaited<ReturnType<typeof names>>;

/** One period: totals and the three breakdowns, each row named. */
export function periodView(facts: Fact[], p: GrowthPeriod, start: string | null, n: Names) {
  const covered = lyCovered(start, p.ly);
  const named = (by: (f: Fact) => string, name: (k: string) => string) => breakdown(facts, p, by, covered).map(r => ({ ...r, name: name(r.key) }));
  return {
    key: p.key, cur: p.cur, ly: p.ly, covered,
    total: change(total(facts, p.cur), covered ? total(facts, p.ly) : null),
    products: named(f => f.product, n.product), reps: named(f => f.rep, n.rep), cities: named(f => f.city, n.city),
  };
}

/** «النمو»: this month to date, the year to date and the last full month against last year, and the 24-month trend. */
export async function growthView(today: string) {
  const [facts, start, n] = await Promise.all([salesFacts(factsFrom(today), today), dataStart(), names()]);
  const monthly = new Map<string, number>();
  for (const f of facts) monthly.set(f.day.slice(0, 7), (monthly.get(f.day.slice(0, 7)) ?? 0) + f.v);
  const year = Number(today.slice(0, 4));
  return {
    today, data_start: start,
    periods: growthPeriods(today).map(p => periodView(facts, p, start, n)) as Array<ReturnType<typeof periodView> & { key: PeriodKey }>,
    trend: { year, months: monthlyTrend(monthly, year, today, start) },
  };
}
export const growthFacts = async (from: string, to: string) => {
  const [facts, start, n] = await Promise.all([salesFacts(from, to), dataStart(), names()]);
  return { facts, start, names: n };
};

/* ───────────────────────── customer movement ───────────────────────── */

type ClientDay = { client: string; day: string; rep: string; v: number };
/** Sales per Daftra customer, day and credited rep, up to `asOf` (all history: «new» needs the first purchase ever). */
async function clientDays(asOf: string): Promise<ClientDay[]> {
  const r = await query<ClientDay>(`SELECT s.client_id::text client, s.invoice_date::text AS day, COALESCE(s.rep_id::text, '') rep, sum(s.value)::float8 v
    FROM daftra_sales_v s WHERE s.client_id IS NOT NULL AND s.invoice_date <= $1::date GROUP BY 1, 2, 3`, [asOf]);
  return r.rows.map(x => ({ ...x, v: Number(x.v) }));
}

/** Customer labels: the linked clinic (daftra_client_links, else clinics.daftra_client_id), else the Daftra name; the follow-up rep. */
async function clientInfo(ids: string[]) {
  if (!ids.length) return new Map<string, { name: string; rep_id: string | null; rep_name: string | null }>();
  const r = await query<{ id: string; name: string; rep_id: string | null; rep_name: string | null }>(`
    SELECT x.id::text id, COALESCE(lc.name, dc.name, NULLIF((SELECT max(i.client_name) FROM daftra_invoices i WHERE i.client_id = x.id), ''), '#' || x.id) AS name,
      l.rep_id::text rep_id, u.name rep_name
    FROM unnest($1::bigint[]) x(id)
    LEFT JOIN daftra_client_links l ON l.client_id = x.id
    LEFT JOIN clinics lc ON lc.id = l.clinic_id
    LEFT JOIN clinics dc ON dc.daftra_client_id = x.id
    LEFT JOIN users u ON u.id = l.rep_id`, [ids]);
  return new Map(r.rows.map(x => [x.id, x]));
}

export type MovementCustomer = { id: string; name: string; rep: string | null; value12: number; last: string };
/**
 * Everything about customer movement up to `asOf`: the purchases, each customer's trailing-12-month value and its rep
 * (the follow-up rep of daftra_client_links, else the rep credited with most of its sales in those 12 months).
 */
export async function movementData(asOf: string) {
  const [rows, start] = await Promise.all([clientDays(asOf), dataStart()]);
  const p: Purchases = purchaseDays([...rows.reduce((m, r) => {
    const k = `${r.client}|${r.day}`; m.set(k, { client: r.client, day: r.day, v: (m.get(k)?.v ?? 0) + r.v }); return m;
  }, new Map<string, { client: string; day: string; v: number }>()).values()]);
  const yearAgo = yearBefore(asOf), value12 = new Map<string, number>(), repSales = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (r.day <= yearAgo) continue;
    value12.set(r.client, (value12.get(r.client) ?? 0) + r.v);
    if (r.rep) { const m = repSales.get(r.client) || new Map<string, number>(); m.set(r.rep, (m.get(r.rep) ?? 0) + r.v); repSales.set(r.client, m); }
  }
  return { p, start, value12, repSales };
}

/** Names, reps and 12-month values of some customers, biggest first. */
export async function describeCustomers(d: Awaited<ReturnType<typeof movementData>>, ids: string[]): Promise<MovementCustomer[]> {
  const [info, reps] = await Promise.all([clientInfo(ids), query<{ id: string; name: string }>("SELECT id::text id, name FROM users WHERE role='sales_rep'")]);
  const repName = new Map(reps.rows.map(r => [r.id, r.name]));
  return ids.map(id => {
    const i = info.get(id), top = [...(d.repSales.get(id) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1])[0]?.[0];
    return { id, name: i?.name ?? `#${id}`, rep: i?.rep_name ?? (top ? repName.get(top) ?? null : null), value12: Math.round(d.value12.get(id) ?? 0), last: d.p.get(id)?.at(-1) ?? "" };
  }).sort((a, b) => b.value12 - a.value12);
}

const LIST_CAP = 100;
const monthsBack = (m: string, n: number) => Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 - (n - 1 - i), 1)); return d.toISOString().slice(0, 7); });

/** «حركة العملاء» of a month (up to today in the current month) with the 11 months before it. */
export async function movementView(month: string, today: string) {
  const end = monthEnd(month), asOf = end < today ? end : today;
  const d = await movementData(asOf);
  const reliable = movementReliable(d.start, month);
  const history = monthsBack(month, 12).filter(m => movementReliable(d.start, m)).map(m => {
    const x = movement(d.p, m, monthEnd(m) < asOf ? monthEnd(m) : asOf);
    return { month: m, new: x.new.length, returned: x.returned.length, lost: x.lost.length, net: x.net, active: x.active };
  });
  const mv = movement(d.p, month, asOf);
  const conc = concentration([...d.value12.values()]);
  const topId = [...d.value12].sort((a, b) => b[1] - a[1])[0]?.[0];
  const list = async (ids: string[]) => ({ count: ids.length, rows: (await describeCustomers(d, ids)).slice(0, LIST_CAP) });
  const [newL, retL, lostL, top] = await Promise.all([list(mv.new), list(mv.returned), list(mv.lost), topId ? describeCustomers(d, [topId]) : Promise.resolve([])]);
  return {
    month, as_of: asOf, data_start: d.start, reliable,
    counts: { new: mv.new.length, returned: mv.returned.length, lost: mv.lost.length, net: mv.net, active: mv.active, active_before: mv.activeBefore },
    concentration: { ...conc, top: top[0] ? { name: top[0].name, value: top[0].value12 } : null },
    history, lists: { new: newL, returned: retL, lost: lostL },
  };
}
