import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { riyadhToday } from "@/lib/riyadh-day";
import { paceStatus } from "@/lib/pace-rules";
import { HOUSE_SELLS, WITH_PRODUCTS } from "@/lib/house";
import { ownerAt, ownerHistory, recordOwner } from "@/lib/owner-history";
import {
  EPS, convert, gap, inBasis, isBasis, monthEnd, monthLockedFor, monthsOf, planYear, prevMonth, sumIn, workDays,
  type Basis, type Both, type Typed, type UnitMix, type YearPlan, unitMix, withMix,
} from "@/lib/targets-core";
import { closedMonths } from "@/lib/period-close";

/**
 * THE sales target model of «الميدان» (rules in lib/targets-core). Everything that shows a target, a sale against it, a
 * shortfall or a pace reads it here: the sales page, the home cards, the pace nudge (lib/sales-pace), rep-board,
 * system-pulse/report-hub, the monthly report, the annual report sheet and the shared field API.
 *
 * - price      : products.daftra_product_id → daftra_products.list_price (Daftra selling price, net of VAT)
 * - owner      : products.rep_id, one rep per product; daftra_sales_v credits him every sale of the product
 * - past owner : product_owner_history — a month's target belongs to the rep who owned the product in that month, as its
 *                frozen sales do (daftra_sales_attrib) and as the targets sent to «المالية» say
 * - annual     : sales_targets (year, product) — typed by the owner in money or units
 * - months     : sales_target_months (month, product) — the rep's split; empty months share the remainder
 * - clinics    : sales_target_clinics (month, product, clinic) — the rep's split of a month
 * - sales      : daftra_sales_v (Daftra invoices, net of refunds, excl. VAT)
 */

export * from "@/lib/targets-core";

export type ProductInfo = {
  id: string; name: string; color: string; rep_id: string | null; rep_name: string | null; rep_active: boolean;
  /** the shared product's second rep (he sees and presents it; its sales stay with the owner) and his recorded share %, not applied yet */
  shared_rep_id: string | null; shared_rep_name: string | null; shared_pct: number | null;
  price: number | null; daftra_product_id: number | null; daftra_name: string | null;
};
export type Actor = { id: string; role: string; manager?: boolean };
export const isOwner = (a: Actor) => a.role === "admin" && !a.manager;

export class TargetError extends Error { constructor(message: string, public status = 400) { super(message); } }

const n = (v: unknown) => Number(v) || 0;
const r2 = (x: number) => Math.round(x * 100) / 100;
const add = (a: Both, b: Both): Both => ({ amount: r2((a.amount ?? 0) + (b.amount ?? 0)), units: r2((a.units ?? 0) + (b.units ?? 0)) });
const ZERO: Both = { amount: 0, units: 0 };

/* ───────────────────────── products: owner and Daftra price ───────────────────────── */

/** Active products with their owner rep and Daftra price (null = «بلا سعر في دفترة»). With repId: that rep's products. */
export async function productList(repId: string | null = null, opts: { inactive?: boolean } = {}): Promise<ProductInfo[]> {
  const r = await query<{ id: string; name: string; color: string; rep_id: string | null; rep_name: string | null; rep_active: boolean; price: number | null; daftra_product_id: string | null; daftra_name: string | null; shared_rep_id: string | null; shared_rep_name: string | null; shared_pct: number | null }>(`
    SELECT p.id::text id, p.name, p.color, p.rep_id::text rep_id, u.name rep_name, COALESCE((u.active OR u.house) AND u.role='sales_rep', false) rep_active,
      p.shared_rep_id::text shared_rep_id, (SELECT s.name FROM users s WHERE s.id = p.shared_rep_id) shared_rep_name, p.shared_pct::float8 shared_pct,
      NULLIF(dp.list_price, 0)::float8 price, p.daftra_product_id::text daftra_product_id, dp.name daftra_name
    FROM products p LEFT JOIN users u ON u.id = p.rep_id LEFT JOIN daftra_products dp ON dp.id = p.daftra_product_id
    WHERE ${opts.inactive ? "true" : "p.active"} ${repId ? "AND p.rep_id = $1" : ""} ORDER BY p.sort_order, p.name`, repId ? [repId] : []);
  return r.rows.map(x => ({ ...x, price: x.price === null ? null : Number(x.price), daftra_product_id: x.daftra_product_id ? Number(x.daftra_product_id) : null }));
}

/**
 * Who owned each product in each month: (product, month YYYY-MM) → rep id. Read from the owner history in one query
 * (lib/owner-history, the rule /api/shared/targets uses); a product with no history belongs to its current owner.
 */
export async function ownersByMonth(products: ProductInfo[]): Promise<(p: ProductInfo, month: string) => string | null> {
  const history = await ownerHistory(products.map(p => p.id));
  return (p, month) => ownerAt(history.get(p.id) || [], month, p.rep_id);
}

/** Names of a rep's products, for labels («المنتج» under his name). */
export async function repProductNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const r = await query<{ rep_id: string; names: string }>(`SELECT rep_id::text rep_id, string_agg(name, ' · ' ORDER BY sort_order, name) names
    FROM products WHERE active AND rep_id = ANY($1::uuid[]) GROUP BY rep_id`, [ids]);
  return new Map(r.rows.map(x => [x.rep_id, x.names]));
}

/** «الربط»: the owner puts one rep, or eliteSkin (lib/house), on a product (null = nobody). Owner only. */
export async function setProductOwner(actor: Actor, productId: string, repId: string | null) {
  if (!isOwner(actor)) throw new TargetError("غير مسموح", 403);
  if (repId && !(await query(`SELECT 1 FROM users WHERE id=$1 AND role='sales_rep' AND ${HOUSE_SELLS}`, [repId])).rowCount) throw new TargetError("المندوب غير موجود", 404);
  // the owner and its history change together: the months before this one keep their owner (targets for «المالية»)
  await transaction(async c => {
    // a share needs an owner, and the owner cannot also be the second rep
    const r = await c.query(`UPDATE products SET rep_id=$2,
        shared_pct = CASE WHEN $2::uuid IS NULL OR shared_rep_id = $2 THEN NULL ELSE shared_pct END,
        shared_rep_id = CASE WHEN $2::uuid IS NULL OR shared_rep_id = $2 THEN NULL ELSE shared_rep_id END WHERE id=$1`, [productId, repId]);
    if (!r.rowCount) throw new TargetError("المنتج غير موجود", 404);
    await recordOwner(c, productId, repId, actor.id);
  });
  await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'owner','product',$2,$3)", [actor.id, productId, JSON.stringify({ rep_id: repId })]).catch(() => undefined);
}
/**
 * «الربط»: a shared product (GRO) gets a second rep, who sees and presents it like its owner (lib/product-scope).
 * Its sales and its targets stay with the owner. `pct` (1–99, optional) records the second rep's agreed share for the
 * day sales and targets are split by it; nothing reads it yet. null rep = not shared. Owner only.
 */
export async function setProductShare(actor: Actor, productId: string, repId: string | null, pct: number | null = null) {
  if (!isOwner(actor)) throw new TargetError("غير مسموح", 403);
  if (repId && pct !== null && !(Number.isFinite(pct) && pct >= 1 && pct <= 99)) throw new TargetError("أدخل نسبة المندوب الثاني بين 1 و99");
  if (repId && !(await query("SELECT 1 FROM users WHERE id=$1 AND role='sales_rep' AND active", [repId])).rowCount) throw new TargetError("المندوب غير موجود", 404);
  const p = (await query<{ rep_id: string | null }>("SELECT rep_id::text rep_id FROM products WHERE id=$1", [productId])).rows[0];
  if (!p) throw new TargetError("المنتج غير موجود", 404);
  if (repId && !p.rep_id) throw new TargetError("اختر مندوب المنتج أولًا ثم المندوب الثاني");
  if (repId && repId === p.rep_id) throw new TargetError("المندوب الثاني هو مندوب المنتج نفسه");
  const share = repId && pct !== null ? Math.round(pct * 100) / 100 : null;
  await query("UPDATE products SET shared_rep_id=$2, shared_pct=$3 WHERE id=$1", [productId, repId, share]);
  await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'share','product',$2,$3)", [actor.id, productId, JSON.stringify({ shared_rep_id: repId, shared_pct: share })]).catch(() => undefined);
}
/** «الربط»: which Daftra product gives this product its price (null = none). Owner only. */
export async function setDaftraLink(actor: Actor, productId: string, daftraId: number | null) {
  if (!isOwner(actor)) throw new TargetError("غير مسموح", 403);
  if (daftraId !== null && !(await query("SELECT 1 FROM daftra_products WHERE id=$1", [daftraId])).rowCount) throw new TargetError("الصنف غير موجود في دفترة", 404);
  const r = await query("UPDATE products SET daftra_product_id=$2 WHERE id=$1", [productId, daftraId]);
  if (!r.rowCount) throw new TargetError("المنتج غير موجود", 404);
  await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'price_link','product',$2,$3)", [actor.id, productId, JSON.stringify({ daftra_product_id: daftraId })]).catch(() => undefined);
}

/* ───────────────────────── targets ───────────────────────── */

type TypedRow = { product_id: string; key: string; basis: Basis; value: string | number };
const typed = (x: { basis: Basis; value: string | number }): Typed => ({ basis: x.basis, value: n(x.value) });

/** Each product's year plan (annual target split over the months) for the given products. */
export async function yearPlans(year: number, products: ProductInfo[]): Promise<Map<string, YearPlan>> {
  const ids = products.map(p => p.id);
  const out = new Map<string, YearPlan>();
  if (!ids.length) return out;
  const [a, m] = await Promise.all([
    query<TypedRow>("SELECT product_id::text product_id, year::text key, basis, value FROM sales_targets WHERE year=$1 AND product_id = ANY($2::uuid[])", [year, ids]),
    query<TypedRow>("SELECT product_id::text product_id, to_char(month,'YYYY-MM') key, basis, value FROM sales_target_months WHERE month >= $1::date AND month < $2::date AND product_id = ANY($3::uuid[])", [`${year}-01-01`, `${year + 1}-01-01`, ids]),
  ]);
  const annual = new Map(a.rows.map(x => [x.product_id, typed(x)]));
  const months = new Map<string, Map<string, Typed>>();
  for (const x of m.rows) { const mm = months.get(x.product_id) || new Map(); mm.set(x.key, typed(x)); months.set(x.product_id, mm); }
  for (const p of products) out.set(p.id, planYear(year, annual.get(p.id) ?? null, months.get(p.id) ?? new Map(), p.price));
  return out;
}

export type UnpricedTarget = { month: string; product_id: string; product_name: string; daftra_product_id: number | null; rep_id: string | null; rep_name: string | null; units: number };
/**
 * Month targets from `from` to `to` (YYYY-MM) that exist in units but have no money side, because the product has no
 * Daftra price. The money export leaves these months out, so a reader must be told they are «بلا سعر», not zero.
 */
export async function unpricedTargets(from: string, to: string, products?: ProductInfo[]): Promise<UnpricedTarget[]> {
  const list = products ?? await productList();
  const out: UnpricedTarget[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    const plans = await yearPlans(y, list);
    for (const p of list) for (const c of plans.get(p.id)!.months) {
      if (c.month < from || c.month > to || c.amount !== null || !((c.units ?? 0) > 0)) continue;
      out.push({ month: c.month, product_id: p.id, product_name: p.name, daftra_product_id: p.daftra_product_id, rep_id: p.rep_id, rep_name: p.rep_name, units: r2(c.units ?? 0) });
    }
  }
  return out;
}

/** Month targets per rep (money and units): month (YYYY-MM) → rep → target. Every rep and month present. */
export async function repTargets(ids: string[], months: string[]): Promise<Map<string, Map<string, Both>>> {
  const out = new Map(months.map(m => [m, new Map(ids.map(id => [id, { ...ZERO }]))]));
  if (!ids.length || !months.length) return out;
  // a month's target goes to the rep who owned the product in that month, not to today's owner
  const products = await productList(), ownerOf = await ownersByMonth(products);
  for (const y of [...new Set(months.map(m => Number(m.slice(0, 4))))]) {
    const plans = await yearPlans(y, products);
    for (const p of products) for (const c of plans.get(p.id)!.months) {
      const row = out.get(c.month), rep = ownerOf(p, c.month); if (!row || !rep || !row.has(rep)) continue;
      row.set(rep, add(row.get(rep)!, c));
    }
  }
  return out;
}
/** Money only: month → rep → amount (the shape system-pulse and the monthly report use). */
export async function targetsByMonth(ids: string[], months: string[]): Promise<Map<string, Map<string, number>>> {
  const t = await repTargets(ids, months);
  return new Map([...t].map(([m, byRep]) => [m, new Map([...byRep].map(([id, b]) => [id, b.amount ?? 0]))]));
}
/** One month: rep → amount. */
export async function monthTargets(ids: string[], month: string): Promise<Map<string, number>> {
  return (await targetsByMonth(ids, [month])).get(month)!;
}
/**
 * Annual targets per rep (money and units) for a year: the sum of his products' annual targets. A product that moved
 * to another rep during the year gives each of them the months he owned it.
 */
export async function annualByRep(year: number, ids: string[] | null = null): Promise<Map<string, Both>> {
  const products = await productList(), ownerOf = await ownersByMonth(products);
  const plans = await yearPlans(year, products);
  const out = new Map<string, Both>();
  const give = (rep: string | null, b: Both) => { if (rep && (!ids || ids.includes(rep))) out.set(rep, add(out.get(rep) ?? ZERO, b)); };
  for (const p of products) {
    const plan = plans.get(p.id)!; if (!plan.annual) continue;
    const owners = plan.months.map(c => ownerOf(p, c.month));
    if (owners.every(o => o === owners[0])) give(owners[0], plan.annual);
    else plan.months.forEach((c, i) => give(owners[i], c));
  }
  return out;
}

/** The team's month targets of a year in money: month (YYYY-MM) → the sum of the active reps' month targets and eliteSkin's, as on /sales. */
export async function companyMonthTargets(year: number): Promise<Map<string, number>> {
  const reps = (await query<{ id: string }>(`SELECT id::text id FROM users WHERE role='sales_rep' AND ${HOUSE_SELLS}`)).rows.map(r => r.id);
  const t = await repTargets(reps, monthsOf(year));
  return new Map([...t].map(([m, byRep]) => [m, Math.round([...byRep.values()].reduce((s, b) => s + (b.amount ?? 0), 0))]));
}
/** The team's month target in money (admin home tile). */
export async function companyMonthTarget(month: string): Promise<number> {
  return (await companyMonthTargets(Number(month.slice(0, 4)))).get(month) ?? 0;
}
/**
 * «هدفي هذا الشهر» (the rep's home) and «الهدف هذا الشهر» (his profile): his «المتابعة» for the month (same target, sales, pace
 * and daily need as /sales), trimmed to the summary and the products with a target or a sale; each product's daily need over the
 * same remaining working days. Null when he has no target this month.
 */
export async function repMonthShare(repId: string, month: string, today = riyadhToday()) {
  const f = await followView(repId, { kind: "month", month }, today);
  const s = f.summary;
  if (!((s.target.amount ?? 0) > 0)) return null;
  const perDay = (t: number | null, v: number | null) => s.days_left ? r2(Math.max(0, (t ?? 0) - (v ?? 0)) / s.days_left) : 0;
  return {
    target: s.target, sales: s.sales, pct: s.pct, target_to_date: s.target_to_date, per_day: s.per_day, days_left: s.days_left, projected: s.projected,
    products: f.products.filter(p => (p.target.amount ?? 0) > 0 || (p.sales.amount ?? 0) > 0).map(p => ({ id: p.id, name: p.name, color: p.color, target: p.target, sales: p.sales, pct: p.pct,
      per_day: { amount: perDay(p.target.amount, p.sales.amount), units: perDay(p.target.units, p.sales.units) } })),
  };
}
export type RepMonthShare = NonNullable<Awaited<ReturnType<typeof repMonthShare>>>;

/* ───────────────────────── sales ───────────────────────── */

export type SaleRow = { rep_id: string | null; product_id: string | null; clinic_id: string | null; clinic: string; city: string; month: string; amount: number; units: number };
/** Daftra sales (net, excl. VAT) between two days, by rep, product, clinic (or Daftra customer) and month. */
export async function salesRows(from: string, to: string, repIds: string[] | null = null): Promise<SaleRow[]> {
  const r = await query<SaleRow & { client_id: string | null }>(`
    SELECT s.rep_id::text rep_id, s.product_id::text product_id, s.clinic_id::text clinic_id, s.client_id::text client_id,
      COALESCE(max(c.name), max(s.client_name), '—') clinic, COALESCE(max(c.city), '') city, to_char(s.month,'YYYY-MM') AS month,
      sum(s.value)::float8 amount, sum(s.quantity)::float8 units
    FROM daftra_sales_v s LEFT JOIN clinics c ON c.id = s.clinic_id
    WHERE s.invoice_date BETWEEN $1::date AND $2::date ${repIds ? "AND s.rep_id = ANY($3::uuid[])" : ""}
    GROUP BY s.rep_id, s.product_id, s.clinic_id, s.client_id, s.month`, repIds ? [from, to, repIds] : [from, to]);
  // a Daftra customer not linked to a clinic is keyed by its customer id
  return r.rows.map(x => ({ ...x, clinic_id: x.clinic_id ?? (x.client_id ? `k${x.client_id}` : null), amount: n(x.amount), units: n(x.units) }));
}

/* ───────────────────────── working days and pace ───────────────────────── */

/** Approved leave days (Sun–Thu) of each rep between two days. */
export async function leaveDays(ids: string[], from: string, to: string): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!ids.length) return out;
  const r = (await query<{ requester_id: string; s: string; e: string }>(
    `SELECT requester_id::text requester_id, start_date::text s, end_date::text e FROM service_requests
      WHERE kind='leave' AND status IN ('approved','completed','closed') AND requester_id = ANY($1::uuid[]) AND start_date <= $3::date AND end_date >= $2::date`,
    [ids, from, to]).catch(() => ({ rows: [] }))).rows;
  for (const x of r) {
    const set = out.get(x.requester_id) || new Set<string>();
    for (const d of workDays(x.s > from ? x.s : from, x.e < to ? x.e : to)) set.add(d);
    out.set(x.requester_id, set);
  }
  return out;
}

export type Period = { kind: "month"; month: string } | { kind: "year"; year: number };
export const periodMonths = (p: Period) => p.kind === "month" ? [p.month] : monthsOf(p.year);
export const periodRange = (p: Period) => p.kind === "month" ? [`${p.month}-01`, monthEnd(p.month)] as const : [`${p.year}-01-01`, `${p.year}-12-31`] as const;
export function parsePeriod(sp: URLSearchParams, today = riyadhToday()): Period {
  const m = sp.get("month"), y = Number(sp.get("year"));
  if (m && /^20\d\d-(0[1-9]|1[0-2])$/.test(m)) return { kind: "month", month: m };
  if (y >= 2020 && y <= 2099) return { kind: "year", year: y };
  return { kind: "month", month: today.slice(0, 7) };
}

export type Summary = {
  target: Both; sales: Both; pct: number | null; remaining: Both; per_day: Both;
  days_left: number; days_passed: number; work_days: number;
  /** month-to-date pace projected to month end (current month only) */
  projected: Both | null; projected_pct: number | null;
  /** the share of the target due by today (by working days) */
  target_to_date: Both;
};
/**
 * Target, sales, achievement, what is left and the daily need for a period (money and units). Sales count up to today.
 * Same working-day formula as lib/sales-pace (Sun–Thu, minus approved leave for one rep), so the numbers agree.
 */
export function summarize(target: Both, sales: Both, from: string, to: string, today: string, off: Set<string> = new Set(), mix?: { target: UnitMix; sales: UnitMix }): Summary {
  const all = workDays(from, to, off), passed = all.filter(d => d <= today), left = all.filter(d => d > today);
  const perDay = (v: number) => left.length ? r2(Math.max(0, v) / left.length) : 0;
  const frac = all.length ? passed.length / all.length : 1;
  const current = today >= from && today <= to;
  // more than one product: every units figure is given per product, never as one sum of boxes and kits
  const names = [...new Set([...(mix?.target ?? []), ...(mix?.sales ?? [])].map(x => x.name))];
  const of = (m: UnitMix | undefined, name: string) => m?.find(x => x.name === name)?.units ?? 0;
  const each = (b: Both, f: (t: number, s: number) => number): Both => names.length > 1 ? { amount: b.amount, units: b.units, by: unitMix(names.map(name => ({ name, units: f(of(mix!.target, name), of(mix!.sales, name)) }))) } : { amount: b.amount, units: b.units };
  const remaining = each({ amount: r2((target.amount ?? 0) - (sales.amount ?? 0)), units: r2((target.units ?? 0) - (sales.units ?? 0)) }, (t, s) => t - s);
  const projected = current && passed.length ? each({ amount: r2((sales.amount ?? 0) / passed.length * all.length), units: r2((sales.units ?? 0) / passed.length * all.length) }, (_t, s) => s / passed.length * all.length) : null;
  return {
    target: each(target, t => t), sales: each(sales, (_t, s) => s), pct: gap(target.amount, sales.amount ?? 0).pct, remaining,
    per_day: each({ amount: perDay(remaining.amount ?? 0), units: perDay(remaining.units ?? 0) }, (t, s) => perDay(t - s)),
    days_left: left.length, days_passed: passed.length, work_days: all.length,
    projected, projected_pct: projected && target.amount ? Math.round((projected.amount ?? 0) / target.amount * 100) : null,
    target_to_date: each({ amount: r2((target.amount ?? 0) * frac), units: r2((target.units ?? 0) * frac) }, t => t * frac),
  };
}

/* ───────────────────────── views for the sales page ───────────────────────── */

const sumRows = (rows: Array<{ amount: number; units: number }>): Both => ({ amount: r2(rows.reduce((s, x) => s + x.amount, 0)), units: r2(rows.reduce((s, x) => s + x.units, 0)) });
const cap = (to: string, today: string) => to < today ? to : today;

/** The rep's (or with null every product's) year: annual targets, the month split and the month's sales per product. */
export async function yearView(year: number, repId: string | null, today = riyadhToday()) {
  const all = await productList(), ownerOf = await ownersByMonth(all);
  // a rep's year: his products, and those he owned in some month of it (`mine` says which months, `current` whether it is still his)
  const products = repId ? all.filter(p => p.rep_id === repId || monthsOf(year).some(m => ownerOf(p, m) === repId)) : all;
  const [plans, sales, versions] = await Promise.all([yearPlans(year, products), salesRows(`${year}-01-01`, cap(`${year}-12-31`, today), repId ? [repId] : null), currentVersions(year)]);
  return {
    year, today, current: today.slice(0, 7),
    products: products.map(p => {
      const plan = plans.get(p.id)!;
      const mine = sales.filter(s => s.product_id === p.id && (!repId || s.rep_id === repId));
      return { ...p, ...plan, version: versions.get(p.id) ?? null, current: !repId || p.rep_id === repId,
        months: plan.months.map(c => ({ ...c, mine: !repId || ownerOf(p, c.month) === repId, sales: sumRows(mine.filter(s => s.month === c.month)) })), sales: sumRows(mine) };
    }),
  };
}

type ClinicTarget = { month: string; product_id: string; clinic_id: string; clinic: string; city: string; typed: Typed };
async function clinicTargets(months: string[], productIds: string[]): Promise<ClinicTarget[]> {
  if (!months.length || !productIds.length) return [];
  const r = await query<{ month: string; product_id: string; clinic_id: string; clinic: string; city: string; basis: Basis; value: string }>(`
    SELECT to_char(t.month,'YYYY-MM') AS month, t.product_id::text product_id, t.clinic_id::text clinic_id, c.name clinic, c.city, t.basis, t.value
    FROM sales_target_clinics t JOIN clinics c ON c.id = t.clinic_id
    WHERE to_char(t.month,'YYYY-MM') = ANY($1::text[]) AND t.product_id = ANY($2::uuid[]) ORDER BY c.name`, [months, productIds]);
  return r.rows.map(x => ({ ...x, typed: typed(x) }));
}

/** The clinics × products editor of one month: each product's month target, its clinic split, last month's split and sales. */
export async function monthView(repId: string, month: string, owner: boolean, today = riyadhToday()) {
  const year = Number(month.slice(0, 4)), prev = prevMonth(month);
  // the products he owned in that month (today's products for the current month and later)
  const all = await productList(), ownerOf = await ownersByMonth(all);
  const products = all.filter(p => ownerOf(p, month) === repId);
  const ids = products.map(p => p.id);
  const [plans, rows, sales, clinics] = await Promise.all([
    yearPlans(year, products), clinicTargets([month, prev], ids),
    salesRows(`${month}-01`, cap(monthEnd(month), today), [repId]),
    // clinics he works with first: in his split, bought his products in the last year, or routed to him in Daftra
    query<{ id: string; name: string; city: string; mine: boolean }>(`
      SELECT c.id::text id, c.name, c.city,
        (EXISTS (SELECT 1 FROM sales_target_clinics t WHERE t.clinic_id = c.id AND t.product_id = ANY($2::uuid[]))
         OR EXISTS (SELECT 1 FROM daftra_client_links l WHERE l.clinic_id = c.id AND l.rep_id = $1)
         OR EXISTS (SELECT 1 FROM daftra_sales_v s WHERE s.clinic_id = c.id AND s.rep_id = $1 AND s.invoice_date > $3::date - 365)) mine
      FROM clinics c WHERE c.active AND c.merged_into IS NULL ORDER BY 4 DESC, c.name`, [repId, ids, `${month}-01`]),
  ]);
  return {
    month, prev, today, locked: monthLockedFor(owner, month, today),
    products: products.map(p => {
      const plan = plans.get(p.id)!, cell = plan.months.find(c => c.month === month)!;
      const basis: Basis = plan.annual?.basis ?? "amount";
      const target = basis === "amount" ? cell.amount : cell.units;
      const mine = rows.filter(r => r.product_id === p.id && r.month === month);
      const distributed = sumIn(mine.map(r => r.typed), basis, p.price) ?? 0;
      return {
        id: p.id, name: p.name, color: p.color, price: p.price, basis, has_annual: !!plan.annual,
        target: { amount: cell.amount, units: cell.units }, auto: cell.auto,
        clinics: mine.map(r => ({ clinic_id: r.clinic_id, typed: r.typed, ...convert(r.typed, p.price) })),
        prev: rows.filter(r => r.product_id === p.id && r.month === prev).map(r => ({ clinic_id: r.clinic_id, typed: r.typed })),
        distributed, remainder: r2((target ?? 0) - distributed),
      };
    }),
    clinics: clinics.rows,
    sales: sales.filter(s => s.product_id && ids.includes(s.product_id)).map(s => ({ clinic_id: s.clinic_id, product_id: s.product_id, amount: s.amount, units: s.units })),
  };
}

/** «المتابعة»: the summary bar, clinics (target, sales, gap — biggest shortfall first) with «خارج التوزيع», and products. */
export async function followView(repId: string, period: Period, today = riyadhToday()) {
  const months = periodMonths(period), [from, to] = periodRange(period);
  // his products today, and those he owned in a month of the period: each month's target counts for its owner of the time
  const all = await productList(), ownerOf = await ownersByMonth(all);
  const products = all.filter(p => p.rep_id === repId || months.some(m => ownerOf(p, m) === repId));
  const ids = products.map(p => p.id), byId = new Map(products.map(p => [p.id, p]));
  const years = [...new Set(months.map(m => Number(m.slice(0, 4))))];
  const [plansByYear, allClinicTargets, sales, off] = await Promise.all([
    Promise.all(years.map(y => yearPlans(y, products))), clinicTargets(months, ids),
    salesRows(from, cap(to, today), [repId]), leaveDays([repId], from, to),
  ]);
  const ctargets = allClinicTargets.filter(t => ownerOf(byId.get(t.product_id)!, t.month) === repId);
  const price = new Map(products.map(p => [p.id, p.price]));
  const name = new Map(products.map(p => [p.id, p.name]));
  // product targets for the period
  const prodTarget = new Map<string, Both>();
  // a units target without a Daftra price has no money side: it is named, never counted as zero money in silence
  const unpriced = new Set<string>();
  for (const plans of plansByYear) for (const p of products) for (const c of plans.get(p.id)!.months) if (months.includes(c.month) && ownerOf(p, c.month) === repId) {
    prodTarget.set(p.id, add(prodTarget.get(p.id) ?? ZERO, c));
    if (c.amount === null && (c.units ?? 0) > 0) unpriced.add(p.name);
  }
  const target = [...prodTarget.values()].reduce(add, ZERO);
  const total = sumRows(sales);
  const pname = (id: string | null) => (id && name.get(id)) || "منتجات أخرى";
  const mix = { target: unitMix([...prodTarget].map(([id, b]) => ({ name: pname(id), units: b.units }))), sales: unitMix(sales.map(x => ({ name: pname(x.product_id), units: x.units }))) };
  // clinics: distributed targets vs sales of the same product in the same month; the rest of his sales is «خارج التوزيع»
  const planned = new Set(ctargets.map(t => `${t.month}|${t.product_id}|${t.clinic_id}`));
  type Row = { clinic_id: string; clinic: string; city: string; target: Both; sales: Both; products: Map<string, { target: Both; sales: Both }> };
  const byClinic = new Map<string, Row>();
  const row = (id: string, clinic: string, city: string) => { let r = byClinic.get(id); if (!r) { r = { clinic_id: id, clinic, city, target: { ...ZERO }, sales: { ...ZERO }, products: new Map() }; byClinic.set(id, r); } return r; };
  const prod = (r: Row, pid: string) => { let x = r.products.get(pid); if (!x) { x = { target: { ...ZERO }, sales: { ...ZERO } }; r.products.set(pid, x); } return x; };
  for (const t of ctargets) { const b = convert(t.typed, price.get(t.product_id) ?? null), r = row(t.clinic_id, t.clinic, t.city); r.target = add(r.target, b); const x = prod(r, t.product_id); x.target = add(x.target, b); }
  const outRows: SaleRow[] = [];
  for (const s of sales) {
    if (s.clinic_id && s.product_id && planned.has(`${s.month}|${s.product_id}|${s.clinic_id}`)) {
      const r = byClinic.get(s.clinic_id)!, b = { amount: s.amount, units: s.units }; r.sales = add(r.sales, b); const x = prod(r, s.product_id); x.sales = add(x.sales, b);
    } else outRows.push(s);
  }
  const outClinics = new Map<string, { clinic_id: string | null; clinic: string; city: string; sales: Both }>();
  for (const s of outRows) { const k = s.clinic_id || "—"; const o = outClinics.get(k) || { clinic_id: s.clinic_id, clinic: s.clinic, city: s.city, sales: { ...ZERO } }; o.sales = add(o.sales, { amount: s.amount, units: s.units }); outClinics.set(k, o); }
  const outMix = (rows: SaleRow[]) => rows.map(x => ({ name: pname(x.product_id), units: x.units }));
  for (const [k, o] of outClinics) o.sales = withMix(o.sales, outMix(outRows.filter(x => (x.clinic_id || "—") === k)));
  const clinics = [...byClinic.values()].map(r => ({
    clinic_id: r.clinic_id, clinic: r.clinic, city: r.city, target: withMix(r.target, [...r.products].map(([pid, x]) => ({ name: pname(pid), units: x.target.units }))),
    sales: withMix(r.sales, [...r.products].map(([pid, x]) => ({ name: pname(pid), units: x.sales.units }))), ...gap(r.target.amount, r.sales.amount ?? 0),
    products: [...r.products].map(([pid, x]) => ({ product_id: pid, name: name.get(pid) || "—", target: x.target, sales: x.sales, ...gap(x.target.amount, x.sales.amount ?? 0) })),
  })).sort((a, b) => b.gap - a.gap);
  return {
    period, today, from, to,
    summary: summarize(target, total, from, to, today, off.get(repId), mix),
    unpriced: [...unpriced],
    clinics,
    out: { ...withMix(sumRows(outRows), outMix(outRows)), clinics: [...outClinics.values()].sort((a, b) => (b.sales.amount ?? 0) - (a.sales.amount ?? 0)) },
    products: products.map(p => {
      const t = prodTarget.get(p.id) ?? { ...ZERO }, s = sumRows(sales.filter(x => x.product_id === p.id));
      return { id: p.id, name: p.name, color: p.color, price: p.price, target: t, sales: s, ...gap(t.amount, s.amount ?? 0) };
    }).concat((() => {
      // sales credited to him for a product he no longer carries (frozen months) stay visible
      const other = sales.filter(x => !x.product_id || !ids.includes(x.product_id));
      return other.length ? [{ id: "other", name: "منتجات أخرى", color: "#888888", price: null, target: { ...ZERO }, sales: sumRows(other), ...gap(0, sumRows(other).amount ?? 0) }] : [];
    })()),
  };
}

/** A rep's invoices with one clinic in a period (only his own product lines). */
export async function clinicInvoices(repId: string, clinicId: string, from: string, to: string) {
  const byClient = clinicId.startsWith("k");
  const r = await query<{ invoice_id: string; no: string; date: string; amount: number; units: number; items: string }>(`
    SELECT s.invoice_id::text invoice_id, s.invoice_no no, s.invoice_date::text date, sum(s.value)::float8 amount, sum(s.quantity)::float8 units,
      string_agg(DISTINCT s.item, '، ') items
    FROM daftra_sales_v s WHERE s.rep_id = $1 AND ${byClient ? "s.client_id = $2::bigint" : "s.clinic_id = $2::uuid"} AND s.invoice_date BETWEEN $3::date AND $4::date
    GROUP BY 1,2,3 ORDER BY 3 DESC`, [repId, byClient ? clinicId.slice(1) : clinicId, from, to]);
  return r.rows.map(x => ({ ...x, amount: n(x.amount), units: n(x.units) }));
}

/** «الفريق»: one row per active rep — target to date, sales, shortfall, and whether his split is complete — then eliteSkin (`house`) when it has a sale or a target. */
export async function teamView(period: Period, today = riyadhToday()) {
  const months = periodMonths(period), [from, to] = periodRange(period);
  const reps = (await query<{ id: string; name: string; house: boolean }>(`SELECT id::text id, name, house FROM users WHERE role='sales_rep' AND ${HOUSE_SELLS} ORDER BY name`)).rows;
  const ids = reps.map(r => r.id);
  const products = await productList();
  const year = Number(months[0].slice(0, 4)), cur = today.slice(0, 7);
  const [targets, sales, off, plans, ctg, unassigned] = await Promise.all([
    repTargets(ids, months), salesRows(from, cap(to, today), null), leaveDays(ids, from, to), yearPlans(year, products),
    clinicTargets([cur], products.map(p => p.id)),
    query<{ v: number }>("SELECT COALESCE(sum(value),0)::float8 v FROM daftra_sales_v WHERE rep_id IS NULL AND invoice_date BETWEEN $1::date AND $2::date", [from, cap(to, today)]),
  ]);
  const pnames = new Map(products.map(p => [p.id, p.name])), pname = (id: string | null) => (id && pnames.get(id)) || "منتجات أخرى";
  const parts = { target: [] as UnitMix, due: [] as UnitMix, ok: true };
  const rows = reps.map(r => {
    const target = months.reduce((s, m) => add(s, targets.get(m)!.get(r.id)!), ZERO);
    const mine = products.filter(p => p.rep_id === r.id), own = sales.filter(s => s.rep_id === r.id);
    // units per product: the target side comes from his products' month plans, and is used only when it adds up to his target
    const tmix = unitMix(mine.flatMap(p => plans.get(p.id)!.months.filter(c => months.includes(c.month)).map(c => ({ name: p.name, units: c.units }))));
    const mix = Math.abs(tmix.reduce((a, x) => a + x.units, 0) - (target.units ?? 0)) < 0.05 ? { target: tmix, sales: unitMix(own.map(s => ({ name: pname(s.product_id), units: s.units }))) } : undefined;
    const sm = summarize(target, sumRows(own), from, to, today, off.get(r.id), mix);
    if (mix) { const f = target.units ? (sm.target_to_date.units ?? 0) / target.units : 0; parts.target.push(...mix.target); parts.due.push(...mix.target.map(x => ({ name: x.name, units: x.units * f }))); } else parts.ok = false;
    // split status: months add up to each annual target, and this month's clinics add up to this month
    const missing: string[] = [];
    for (const p of mine) {
      const plan = plans.get(p.id)!; if (!plan.annual) continue;
      if (plan.unpriced) missing.push(`${p.name}: بلا سعر في دفترة`);
      if (Math.abs(plan.remainder) > EPS) missing.push(`${p.name}: الشهور`);
      if (cur.startsWith(String(year))) {
        const b = plan.annual.basis, cell = plan.months.find(c => c.month === cur)!, monthT = b === "amount" ? cell.amount : cell.units;
        const split = sumIn(ctg.filter(t => t.product_id === p.id).map(t => t.typed), b, p.price) ?? 0;
        if ((monthT ?? 0) > EPS && Math.abs((monthT ?? 0) - split) > EPS) missing.push(`${p.name}: العيادات`);
      }
    }
    const due = sm.target_to_date.amount ?? 0, got = sm.sales.amount ?? 0;
    const pct = due > 0 ? Math.round(got / due * 100) : null;
    return {
      rep_id: r.id, name: r.name, house: r.house, products: mine.map(p => p.name), target: sm.target, target_to_date: sm.target_to_date, sales: sm.sales,
      shortfall: r2(Math.max(0, due - got)), pct, status: due > 0 ? paceStatus(pct) : "none" as const,
      projected: sm.projected, projected_pct: sm.projected_pct,
      split: { complete: !missing.length && mine.some(p => plans.get(p.id)!.annual), missing, targeted: mine.some(p => plans.get(p.id)!.annual) },
    };
  }).filter(r => !r.house || r.products.length > 0 || (r.target.amount ?? 0) > 0 || (r.target.units ?? 0) > 0 || (r.sales.amount ?? 0) !== 0)
    .sort((a, b) => Number(a.house) - Number(b.house) || b.shortfall - a.shortfall);
  const total = rows.reduce((s, r) => ({ target: add(s.target, r.target), due: add(s.due, r.target_to_date), sales: add(s.sales, r.sales) }), { target: ZERO, due: ZERO, sales: ZERO });
  // One team figure everywhere (the same as sales-pace's team.actual): the sales credited to a rep, active or not.
  // A rep who left keeps the sales of the months whose attribution is frozen; `company` adds the sales with no rep.
  const formerSales = sumRows(sales.filter(s => s.rep_id && !ids.includes(s.rep_id)));
  total.sales = add(total.sales, formerSales);
  total.sales = withMix(total.sales, sales.filter(s => s.rep_id).map(s => ({ name: pname(s.product_id), units: s.units })));
  if (parts.ok) { total.target = withMix(total.target, parts.target); total.due = withMix(total.due, parts.due); }
  const noRep = r2(n(unassigned.rows[0]?.v));
  return { period, today, from, to, reps: rows, total, unassigned: noRep, former: formerSales.amount ?? 0, company: r2((total.sales.amount ?? 0) + noRep) };
}

/** «الأصناف»: per product — owner, Daftra price, target and sales (money and units), shortfall to date, 6-month trend. */
export async function productsView(period: Period, today = riyadhToday()) {
  const months = periodMonths(period), [from, to] = periodRange(period);
  const products = await productList();
  const cur = today.slice(0, 7), trendMonths = Array.from({ length: 6 }, (_, i) => { const d = new Date(Date.UTC(Number(cur.slice(0, 4)), Number(cur.slice(5, 7)) - 6 + i, 1)); return d.toISOString().slice(0, 7); });
  const years = [...new Set(months.map(m => Number(m.slice(0, 4))))];
  const [plansByYear, sales, trend] = await Promise.all([
    Promise.all(years.map(y => yearPlans(y, products))), salesRows(from, cap(to, today), null), salesRows(`${trendMonths[0]}-01`, today, null),
  ]);
  return {
    period, today, months: trendMonths,
    products: products.map(p => {
      let target = { ...ZERO };
      for (const plans of plansByYear) for (const c of plans.get(p.id)!.months) if (months.includes(c.month)) target = add(target, c);
      const s = sumRows(sales.filter(x => x.product_id === p.id));
      const sm = summarize(target, s, from, to, today);
      return {
        id: p.id, name: p.name, color: p.color, rep_id: p.rep_id, rep_name: p.rep_name, rep_active: p.rep_active, price: p.price, daftra_name: p.daftra_name,
        target, sales: s, target_to_date: sm.target_to_date, shortfall: r2(Math.max(0, (sm.target_to_date.amount ?? 0) - (s.amount ?? 0))), pct: sm.pct,
        trend: trendMonths.map(m => r2(trend.filter(x => x.product_id === p.id && x.month === m).reduce((a, x) => a + x.amount, 0))),
      };
    }),
  };
}

/* ───────────────────────── writes ───────────────────────── */

const num = (v: unknown, max = 1e10): number => { const x = Number(v); if (!Number.isFinite(x) || x < 0 || x > max) throw new TargetError("قيمة غير صحيحة"); return Math.round(x * 100) / 100; };
const monthKey = (v: unknown) => { const s = String(v ?? ""); if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(s)) throw new TargetError("شهر غير صحيح"); return s; };
const yearKey = (v: unknown) => { const y = Number(v); if (!Number.isInteger(y) || y < 2020 || y > 2099) throw new TargetError("سنة غير صحيحة"); return y; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown) => { const s = String(v ?? ""); if (!UUID.test(s)) throw new TargetError("معرّف غير صحيح"); return s; };
const basisOf = (v: unknown): Basis => { if (!isBasis(v)) throw new TargetError("اختر المبلغ أو الوحدات"); return v; };

type Locked = { id: string; rep_id: string | null; price: number | null };
async function lockProduct(c: PoolClient, productId: string, year: number): Promise<Locked> {
  await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`targets:${productId}:${year}`]);
  const r = await c.query<{ id: string; rep_id: string | null; price: number | null }>(`SELECT p.id::text id, p.rep_id::text rep_id, NULLIF(dp.list_price,0)::float8 price
    FROM products p LEFT JOIN daftra_products dp ON dp.id = p.daftra_product_id WHERE p.id=$1 AND p.active`, [productId]);
  if (!r.rows[0]) throw new TargetError("المنتج غير موجود", 404);
  return { ...r.rows[0], price: r.rows[0].price === null ? null : Number(r.rows[0].price) };
}
/** Owner: any product, any month. Rep: his own products, the current month and later. Sales manager: never. */
function mayEdit(actor: Actor, p: Locked, months: string[], today: string) {
  if (isOwner(actor)) return;
  if (actor.role !== "sales_rep" || p.rep_id !== actor.id) throw new TargetError("غير مسموح", 403);
  if (months.some(m => monthLockedFor(false, m, today))) throw new TargetError("الأشهر الماضية مقفلة — يعدّلها المالك فقط", 403);
}
async function annualOf(c: PoolClient, year: number, productId: string): Promise<Typed | null> {
  const r = await c.query<{ basis: Basis; value: string }>("SELECT basis, value FROM sales_targets WHERE year=$1 AND product_id=$2", [year, productId]);
  return r.rows[0] ? typed(r.rows[0]) : null;
}
/** Without a Daftra price nothing converts, so the split has to use the annual target's basis. */
function needSameBasis(t: Typed, annual: Typed, price: number | null) {
  if (inBasis(t, annual.basis, price) === null) throw new TargetError("لا يوجد سعر لهذا المنتج في دفترة؛ وزّع بنفس وحدة الهدف السنوي");
}

type MonthRow = { m: string; basis: Basis; value: string };
type ClinicRow = { m: string; clinic_id: string; basis: Basis; value: string };
const monthRowsOf = async (c: PoolClient, pid: string, year: number) => (await c.query<MonthRow>(
  "SELECT to_char(month,'YYYY-MM') m, basis, value FROM sales_target_months WHERE product_id=$1 AND month >= $2::date AND month < $3::date ORDER BY month", [pid, `${year}-01-01`, `${year + 1}-01-01`])).rows;
const clinicRowsOf = async (c: PoolClient, pid: string, year: number) => (await c.query<ClinicRow>(
  "SELECT to_char(month,'YYYY-MM') m, clinic_id::text clinic_id, basis, value FROM sales_target_clinics WHERE product_id=$1 AND month >= $2::date AND month < $3::date ORDER BY month, clinic_id", [pid, `${year}-01-01`, `${year + 1}-01-01`])).rows;
const cellIn = (plan: YearPlan, m: string, b: Basis) => { const x = plan.months.find(k => k.month === m)!; return b === "amount" ? x.amount : x.units; };
const unitAr = (b: Basis) => b === "amount" ? "ر.س" : "وحدة";
const fmtN = (v: number) => r2(v).toLocaleString("en-US");

export type ClinicsOver = { month: string; split: number; limit: number };
/**
 * The months whose target went down (from `before` to `after`) below what their clinics already carry, in basis `b`.
 * A month's clinics are never more than the month, so such a change is refused until the clinic split is lowered.
 */
function clinicsOver(before: YearPlan, after: YearPlan, clinics: ClinicRow[], b: Basis, price: number | null): ClinicsOver[] {
  const out: ClinicsOver[] = [];
  for (const m of [...new Set(clinics.map(x => x.m))]) {
    const limit = cellIn(after, m, b) ?? 0;
    if (limit >= (cellIn(before, m, b) ?? 0) - EPS / 2) continue;
    const split = sumIn(clinics.filter(x => x.m === m).map(typed), b, price);
    if (split === null || split > limit + EPS) out.push({ month: m, split: split ?? 0, limit: r2(limit) });
  }
  return out;
}
const clinicsOverMsg = (over: ClinicsOver[], b: Basis) =>
  `مجموع توزيع العيادات يتجاوز هدف الشهر بعد التغيير في ${over.map(x => `${x.month} (${fmtN(x.split)} مقابل ${fmtN(x.limit)} ${unitAr(b)})`).join("، ")} — عدّل توزيع العيادات أولًا`;

export type AnnualEffect = {
  action: "set" | "delete"; saved: boolean; year: number; product_id: string;
  /** why the change cannot be saved as asked (typed months above the new target, clinics above a lowered month); null = it can */
  blocked: string | null;
  /** an approved target is being changed or deleted: the save needs a reason; `version` is the number the save was given */
  needs_reason?: boolean; version?: number;
  /** closed months whose target stays as it was closed (they do not take part in the re-spread) */
  closed_kept?: string[];
  annual_before: Typed | null; annual_after: Typed | null;
  /** the months this change moves: `before` in annual_before's basis, `after` in annual_after's (money when there is none); `past` = before the current month */
  months: Array<{ month: string; before: number | null; after: number | null; was: "auto" | "typed" | "none"; now: "auto" | "typed" | "none"; past: boolean }>;
  clinics_over: ClinicsOver[];
  /** clinic splits that go with the target (a delete): month and how many clinics */
  clinics_cleared: Array<{ month: string; clinics: number }>;
  /** typed months after the change, and what no month carries, in annual_after's basis */
  typed_sum: number; unallocated: number;
};

/**
 * The owner sets a product's annual target (money or units), or deletes it — two different requests: an empty value or
 * a zero is refused, a delete has to say `delete: true`. `dry` returns the effect and saves nothing; the same effect is
 * returned after a save.
 *
 * - A new target moves the automatic months only (typed months stay). The effect lists every month that moves and
 *   marks the past ones, because those are the months «المالية» may already have paid commissions by.
 * - A new target below the typed months, or one that lowers a month below its clinic split, is refused (409) with the
 *   figures: two distributions that disagree are never left behind.
 * - A delete removes the year's target with its typed months and clinic splits, so no month keeps exporting a target
 *   the owner deleted.
 * - Every saved change keeps the year as it was in sales_target_changes (append-only) and in the audit log.
 */
export async function setAnnual(actor: Actor, b: { year: unknown; product_id: unknown; basis?: unknown; value?: unknown; delete?: unknown; dry?: unknown; reason?: unknown }, today = riyadhToday()): Promise<AnnualEffect> {
  if (!isOwner(actor)) throw new TargetError("الأهداف يحددها المالك فقط", 403);
  const year = yearKey(b.year), pid = uuid(b.product_id), del = b.delete === true, dry = b.dry === true;
  const empty = b.value === null || b.value === undefined || b.value === "";
  if (del && !empty && Number(b.value) !== 0) throw new TargetError("طلب غير واضح: حذف الهدف لا تُرسل معه قيمة");
  if (!del && (empty || Number(b.value) === 0)) throw new TargetError("اكتب قيمة الهدف السنوي. لإلغاء الهدف اختر «حذف الهدف» صراحةً");
  const want: Typed | null = del ? null : { basis: basisOf(b.basis), value: num(b.value) };
  const cur = today.slice(0, 7);
  return transaction(async c => {
    const p = await lockProduct(c, pid, year);
    const annual = await annualOf(c, year, pid);
    const mr = await monthRowsOf(c, pid, year), cr = await clinicRowsOf(c, pid, year);
    if (!want && !annual && !mr.length && !cr.length) throw new TargetError("لا يوجد هدف لهذا المنتج في هذه السنة", 404);
    const had = new Map(mr.map(x => [x.m, typed(x)]));
    const closed = [...await closedMonths(c)].filter(m => m.startsWith(`${year}-`)).sort();
    if (!want && closed.length) throw new TargetError(`لا يُحذف هدف سنة فيها شهور مقفلة (${closed.join("، ")}). أعد فتح إقفالها أولًا`, 409);
    if (want) for (const t of had.values()) needSameBasis(t, want, p.price);
    const before = planYear(year, annual, had, p.price);
    // a closed month keeps the target it was closed with: an automatic one is written down before the year is re-spread
    const frozen: Array<{ month: string; t: Typed }> = [];
    if (want && annual) for (const m of closed) {
      const cell = before.months.find(k => k.month === m)!;
      if (!cell.auto) continue;
      const v = cellIn(before, m, want.basis);
      if (v === null) throw new TargetError("لا يوجد سعر لهذا المنتج في دفترة؛ لا يمكن تغيير أساس الهدف وفي السنة شهور مقفلة");
      frozen.push({ month: m, t: { basis: want.basis, value: r2(v) } });
    }
    const next = want ? new Map([...had, ...frozen.map(f => [f.month, f.t] as [string, Typed])]) : new Map<string, Typed>(), gone = want ? [] : cr;
    const plan = planYear(year, want, next, p.price);
    const b0: Basis = annual?.basis ?? "amount", b1: Basis = want?.basis ?? b0;
    const over = want ? clinicsOver(before, plan, cr, b1, p.price) : [];
    const blocked = !want ? null
      : plan.over ? `الهدف الجديد أقل من مجموع الشهور المحددة (${fmtN(plan.distributed)} ${unitAr(b1)}) بـ ${fmtN(-plan.remainder)} ${unitAr(b1)} — عدّل الشهور المحددة أولًا`
      : over.length ? clinicsOverMsg(over, b1) : null;
    const kind = (pl: YearPlan, m: string) => { const x = pl.months.find(k => k.month === m)!; return x.typed ? "typed" as const : x.auto ? "auto" as const : "none" as const; };
    const months = monthsOf(year).map(m => ({ month: m, before: cellIn(before, m, b0), after: cellIn(plan, m, b1), was: kind(before, m), now: kind(plan, m), past: m < cur }))
      .filter(x => !frozen.some(f => f.month === x.month))
      .filter(x => (x.was !== x.now && (x.was !== "none" || x.now !== "auto" || (x.after ?? 0) !== 0)) || (b0 !== b1 && x.was !== "none") || (x.before === null) !== (x.after === null) || r2(x.before ?? 0) !== r2(x.after ?? 0));
    const goneBy = new Map<string, number>();
    for (const x of gone) goneBy.set(x.m, (goneBy.get(x.m) ?? 0) + 1);
    const effect: AnnualEffect = {
      action: want ? "set" : "delete", saved: false, year, product_id: pid, blocked, annual_before: annual, annual_after: want, months, clinics_over: over,
      clinics_cleared: [...goneBy].map(([month, clinics]) => ({ month, clinics })), typed_sum: plan.distributed, unallocated: plan.unallocated,
      closed_kept: frozen.map(f => f.month),
    };
    // a first target needs no reason; changing or deleting an approved one does, and it is kept with the version
    const reason = String(b.reason ?? "").trim().slice(0, 500);
    effect.needs_reason = !!annual;
    if (dry) return effect;
    if (blocked) throw new TargetError(blocked, 409);
    if (annual && reason.length < REASON_MIN) throw new TargetError("اكتب سبب تعديل الهدف المعتمد (5 أحرف على الأقل)");
    if (want) { await c.query(`INSERT INTO sales_targets(year, product_id, basis, value, set_by) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT (year, product_id) DO UPDATE SET basis=EXCLUDED.basis, value=EXCLUDED.value, set_by=EXCLUDED.set_by, updated_at=now()`, [year, pid, want.basis, want.value, actor.id]);
      for (const f of frozen) await c.query(`INSERT INTO sales_target_months(month, product_id, basis, value, set_by) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT (month, product_id) DO UPDATE SET basis=EXCLUDED.basis, value=EXCLUDED.value, set_by=EXCLUDED.set_by, updated_at=now()`, [`${f.month}-01`, pid, f.t.basis, f.t.value, actor.id]);
    }
    else {
      await c.query("DELETE FROM sales_target_clinics WHERE product_id=$1 AND month >= $2::date AND month < $3::date", [pid, `${year}-01-01`, `${year + 1}-01-01`]);
      await c.query("DELETE FROM sales_target_months WHERE product_id=$1 AND month >= $2::date AND month < $3::date", [pid, `${year}-01-01`, `${year + 1}-01-01`]);
      await c.query("DELETE FROM sales_targets WHERE year=$1 AND product_id=$2", [year, pid]);
    }
    // the year as it was and as it is now: the only copy of what an explicit delete removes
    const version = await recordVersion(c, actor.id, want ? "set_annual" : "delete_annual", year, pid, yearSnap(annual, had, cr), yearSnap(want, next, want ? cr : []), reason);
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'product',$3,$4)",
      [actor.id, want ? "set_target" : "delete_target", pid, JSON.stringify({ year, version, reason, before: annual, after: want, months_removed: want ? 0 : mr.length, clinics_removed: gone.length })]);
    return { ...effect, saved: true, version };
  });
}

/** Each confirmed change of a product's year is a numbered version: the year before and after it, who approved it, when and why. Append-only. */
async function recordVersion(c: PoolClient, actorId: string, action: "set_annual" | "delete_annual", year: number, pid: string, before: string, after: string, reason: string): Promise<number> {
  const r = await c.query<{ version: number }>(`INSERT INTO sales_target_changes(changed_by, action, year, product_id, before, after, reason, version)
    VALUES($1,$2,$3,$4,$5,$6,$7,(SELECT COALESCE(max(version),0)+1 FROM sales_target_changes WHERE product_id=$4 AND year=$3)) RETURNING version`, [actorId, action, year, pid, before, after, reason]);
  return r.rows[0].version;
}
/** A closed month's target is fixed until the owner reopens the month (lib/period-close). */
const CLOSED_MSG = (months: string[]) => `${months.length > 1 ? "الشهور" : "الشهر"} ${months.join("، ")} ${months.length > 1 ? "مقفلة" : "مقفل"}: لا يتغير ${months.length > 1 ? "هدفها" : "هدفه"} إلا بعد إعادة فتح الإقفال`;
async function refuseClosed(c: PoolClient, months: string[]) {
  const closed = await closedMonths(c), hit = months.filter(m => closed.has(m)).sort();
  if (hit.length) throw new TargetError(CLOSED_MSG(hit), 409);
}
const yearSnap = (a: Typed | null, rows: Map<string, Typed>, clinics: ClinicRow[]) => JSON.stringify({
  annual: a, months: [...rows].sort(([x], [y]) => x.localeCompare(y)).map(([month, t]) => ({ month, ...t })),
  clinics: clinics.map(x => ({ month: x.m, clinic_id: x.clinic_id, basis: x.basis, value: n(x.value) })),
});
export const REASON_MIN = 5;

export type TargetVersion = { version: number; at: string; by: string | null; action: "set_annual" | "delete_annual"; reason: string; before: Typed | null; after: Typed | null; months_changed: number };
/** The versions of a product's year, newest first, and the current one of every product of a year. */
export async function targetVersions(year: number, productId: string): Promise<TargetVersion[]> {
  const r = await query<{ version: number; at: string; by: string | null; action: TargetVersion["action"]; reason: string; before: { annual: Typed | null; months: Array<{ month: string; value: number }> }; after: { annual: Typed | null; months: Array<{ month: string; value: number }> } }>(`
    SELECT c.version, to_char(c.changed_at AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD HH24:MI') AS at, u.name AS by, c.action, c.reason, c.before, c.after
    FROM sales_target_changes c LEFT JOIN users u ON u.id = c.changed_by WHERE c.year=$1 AND c.product_id=$2 ORDER BY c.version DESC`, [yearKey(year), uuid(productId)]);
  return r.rows.map(x => {
    const b = new Map((x.before.months ?? []).map(m => [m.month, m.value])), a = new Map((x.after.months ?? []).map(m => [m.month, m.value]));
    const moved = [...new Set([...b.keys(), ...a.keys()])].filter(m => b.get(m) !== a.get(m)).length;
    return { version: x.version, at: x.at, by: x.by, action: x.action, reason: x.reason, before: x.before.annual ?? null, after: x.after.annual ?? null, months_changed: moved };
  });
}
export async function currentVersions(year: number): Promise<Map<string, { version: number; at: string; by: string | null }>> {
  const r = await query<{ product_id: string; version: number; at: string; by: string | null }>(`
    SELECT DISTINCT ON (c.product_id) c.product_id::text product_id, c.version, to_char(c.changed_at AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD') AS at, u.name AS by
    FROM sales_target_changes c LEFT JOIN users u ON u.id = c.changed_by WHERE c.year=$1 ORDER BY c.product_id, c.version DESC`, [year]).catch(() => ({ rows: [] }));
  return new Map(r.rows.map(x => [x.product_id, { version: x.version, at: x.at, by: x.by }]));
}

/** The rep (or the owner) sets some months of a product's split; value null clears a month back to «تلقائي». */
export async function setMonths(actor: Actor, b: { year: unknown; product_id: unknown; months: unknown }, today = riyadhToday()) {
  const year = yearKey(b.year), pid = uuid(b.product_id);
  if (!Array.isArray(b.months) || !b.months.length || b.months.length > 12) throw new TargetError("بيانات غير صحيحة");
  const rows = b.months.map((x: { month?: unknown; basis?: unknown; value?: unknown }) => {
    const month = monthKey(x?.month); if (!month.startsWith(String(year))) throw new TargetError("شهر خارج السنة");
    return { month, t: x?.value === null || x?.value === undefined || x?.value === "" ? null : { basis: basisOf(x.basis), value: num(x.value) } };
  });
  if (new Set(rows.map(r => r.month)).size !== rows.length) throw new TargetError("شهر مكرر");
  return transaction(async c => {
    const p = await lockProduct(c, pid, year);
    mayEdit(actor, p, rows.map(r => r.month), today);
    await refuseClosed(c, rows.map(r => r.month));
    const annual = await annualOf(c, year, pid);
    if (!annual) throw new TargetError("لا يوجد هدف سنوي لهذا المنتج بعد", 409);
    for (const r of rows) if (r.t) needSameBasis(r.t, annual, p.price);
    const next = new Map((await monthRowsOf(c, pid, year)).map(x => [x.m, typed(x)]));
    const before = planYear(year, annual, next, p.price);
    // the rep's past months are history: an automatic past month keeps today's share, written down, so his split of
    // the months ahead never moves it
    const frozen: Array<{ month: string; t: Typed }> = [];
    if (!isOwner(actor)) {
      for (const cell of before.months) if (cell.auto && monthLockedFor(false, cell.month, today)) {
        const v = annual.basis === "amount" ? cell.amount : cell.units;
        if (v !== null) { const t = { basis: annual.basis, value: r2(v) }; frozen.push({ month: cell.month, t }); next.set(cell.month, t); }
      }
    }
    for (const r of rows) { if (r.t) next.set(r.month, r.t); else next.delete(r.month); }
    const plan = planYear(year, annual, next, p.price);
    if (plan.over) throw new TargetError(`مجموع الشهور يتجاوز الهدف السنوي بـ ${Math.round(-plan.remainder).toLocaleString("en-US")} ${annual.basis === "amount" ? "ر.س" : "وحدة"}`, 409);
    // a month that goes down (typed lower, or an automatic month squeezed by the others) must still cover its clinics
    const tight = clinicsOver(before, plan, await clinicRowsOf(c, pid, year), annual.basis, p.price);
    if (tight.length) throw new TargetError(clinicsOverMsg(tight, annual.basis), 409);
    const auto_changed = plan.months.filter(x => x.auto).map(x => ({ month: x.month, before: cellIn(before, x.month, annual.basis), after: cellIn(plan, x.month, annual.basis) }))
      .filter(x => r2(x.before ?? 0) !== r2(x.after ?? 0));
    for (const r of [...frozen, ...rows]) {
      if (r.t) await c.query(`INSERT INTO sales_target_months(month, product_id, basis, value, set_by) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT (month, product_id) DO UPDATE SET basis=EXCLUDED.basis, value=EXCLUDED.value, set_by=EXCLUDED.set_by, updated_at=now()`, [`${r.month}-01`, pid, r.t.basis, r.t.value, actor.id]);
      else await c.query("DELETE FROM sales_target_months WHERE month=$1 AND product_id=$2", [`${r.month}-01`, pid]);
    }
    return { remainder: plan.remainder, distributed: plan.distributed, unallocated: plan.unallocated, auto_changed };
  });
}

/** The rep (or the owner) replaces a product's clinic split for one month. Never more than the month's target. */
export async function setClinics(actor: Actor, b: { month: unknown; product_id: unknown; rows: unknown }, today = riyadhToday()) {
  const month = monthKey(b.month), year = Number(month.slice(0, 4)), pid = uuid(b.product_id);
  if (!Array.isArray(b.rows) || b.rows.length > 500) throw new TargetError("بيانات غير صحيحة");
  const rows = b.rows.map((x: { clinic_id?: unknown; basis?: unknown; value?: unknown }) => ({ clinic_id: uuid(x?.clinic_id), t: { basis: basisOf(x?.basis), value: num(x?.value) } })).filter(r => r.t.value > 0);
  if (new Set(rows.map(r => r.clinic_id)).size !== rows.length) throw new TargetError("عيادة مكررة");
  return transaction(async c => {
    const p = await lockProduct(c, pid, year);
    mayEdit(actor, p, [month], today);
    await refuseClosed(c, [month]);
    const annual = await annualOf(c, year, pid);
    if (!annual) throw new TargetError("لا يوجد هدف سنوي لهذا المنتج بعد", 409);
    for (const r of rows) needSameBasis(r.t, annual, p.price);
    if (rows.length) {
      const ok = await c.query<{ id: string }>("SELECT id::text id FROM clinics WHERE id = ANY($1::uuid[]) AND active AND merged_into IS NULL", [rows.map(r => r.clinic_id)]);
      if (ok.rows.length !== rows.length) throw new TargetError("عيادة غير موجودة أو متوقفة");
    }
    const mr = await c.query<{ m: string; basis: Basis; value: string }>("SELECT to_char(month,'YYYY-MM') m, basis, value FROM sales_target_months WHERE product_id=$1 AND month >= $2::date AND month < $3::date", [pid, `${year}-01-01`, `${year + 1}-01-01`]);
    const plan = planYear(year, annual, new Map(mr.rows.map(x => [x.m, typed(x)])), p.price);
    const cell = plan.months.find(x => x.month === month)!;
    const limit = (annual.basis === "amount" ? cell.amount : cell.units) ?? 0;
    const split = sumIn(rows.map(r => r.t), annual.basis, p.price) ?? 0;
    if (split > limit + EPS) throw new TargetError(`مجموع العيادات يتجاوز هدف الشهر بـ ${Math.round(split - limit).toLocaleString("en-US")} ${annual.basis === "amount" ? "ر.س" : "وحدة"}`, 409);
    await c.query("DELETE FROM sales_target_clinics WHERE month=$1 AND product_id=$2", [`${month}-01`, pid]);
    for (const r of rows) await c.query("INSERT INTO sales_target_clinics(month, product_id, clinic_id, basis, value, set_by) VALUES($1,$2,$3,$4,$5,$6)", [`${month}-01`, pid, r.clinic_id, r.t.basis, r.t.value, actor.id]);
    return { distributed: split, remainder: r2(limit - split) };
  });
}

/* ───────────────────────── «أهداف المناديب»: a rep's month target in money ───────────────────────── */

export type RepMonthGoal = {
  rep_id: string; name: string; products: Array<{ id: string; name: string; color: string; price: number | null }>;
  target: number; sales: number; pct: number | null; per_day: number; days_left: number;
  /** his products with a units target this month and no Daftra price: their money is not in `target` */
  unpriced: string[];
};
/** Every active rep's month (and eliteSkin's while it has products): target (the sum of his products), Daftra sales so far, % of the target, and the daily need (Sun–Thu, minus his leave). */
export async function repMonthGoals(month: string, today = riyadhToday()) {
  const reps = (await query<{ id: string; name: string }>(`SELECT id::text id, name FROM users u WHERE role='sales_rep' AND ${WITH_PRODUCTS} ORDER BY house, name`)).rows;
  const ids = reps.map(r => r.id), from = `${month}-01`, to = monthEnd(month);
  const [targets, sales, off, products] = await Promise.all([repTargets(ids, [month]), from <= today ? salesRows(from, cap(to, today), ids) : Promise.resolve([] as SaleRow[]), leaveDays(ids, from, to), productList()]);
  const noPrice = await unpricedTargets(month, month, products);
  const goals: RepMonthGoal[] = reps.map(r => {
    const t = targets.get(month)!.get(r.id)!, s = sumRows(sales.filter(x => x.rep_id === r.id));
    const sm = summarize(t, s, from, to, today, off.get(r.id));
    return {
      rep_id: r.id, name: r.name, products: products.filter(p => p.rep_id === r.id).map(p => ({ id: p.id, name: p.name, color: p.color, price: p.price })),
      target: t.amount ?? 0, sales: s.amount ?? 0, pct: sm.pct, per_day: sm.per_day.amount ?? 0, days_left: sm.days_left,
      unpriced: noPrice.filter(x => x.rep_id === r.id).map(x => x.product_name),
    };
  });
  return { month, today, days_left: summarize(ZERO, ZERO, from, to, today).days_left, reps: goals };
}

export type RepMonthChange = { product_id: string; name: string; before: number; after: number; annual_before: number | null; annual_after: number; clinics_over: ClinicsOver[] };
/**
 * The owner sets a rep's month target in money. It is split over his products by their current share of the month
 * (equal shares when the month has none) and written as each product's month. Each product's earlier months that
 * were automatic are written down first, so history doesn't move; when the months no longer fit the annual target,
 * the annual target grows by the excess (in its own basis). `dry` returns the changes without saving them.
 */
export async function setRepMonth(actor: Actor, b: { rep_id: unknown; month: unknown; amount: unknown; dry?: unknown }, today = riyadhToday()) {
  if (!isOwner(actor)) throw new TargetError("الأهداف يحددها المالك فقط", 403);
  const rep = uuid(b.rep_id), month = monthKey(b.month), year = Number(month.slice(0, 4)), amount = num(b.amount), dry = b.dry === true;
  if (amount <= 0) throw new TargetError("اكتب هدفًا أكبر من صفر");
  const who = (await query<{ name: string }>(`SELECT name FROM users WHERE id=$1 AND role='sales_rep' AND ${HOUSE_SELLS}`, [rep])).rows[0];
  if (!who) throw new TargetError("المندوب غير موجود", 404);
  const mine = (await productList(rep)).sort((x, y) => x.id.localeCompare(y.id));
  if (!mine.length) throw new TargetError(`${who.name} غير مسؤول عن أي منتج — حدّده في «الربط»`, 409);
  return transaction(async c => {
    await refuseClosed(c, [month]);
    const state = [];
    for (const p of mine) {
      await lockProduct(c, p.id, year);
      const annual = await annualOf(c, year, p.id);
      const months = new Map((await monthRowsOf(c, p.id, year)).map(x => [x.m, typed(x)]));
      const plan = planYear(year, annual, months, p.price);
      state.push({ p, annual, months, plan, clinics: await clinicRowsOf(c, p.id, year), before: plan.months.find(x => x.month === month)!.amount ?? 0 });
    }
    const total = state.reduce((s, x) => s + x.before, 0);
    let left = amount;
    const changes: RepMonthChange[] = [];
    for (const [i, x] of state.entries()) {
      const share = i === state.length - 1 ? r2(left) : r2(amount * (total > EPS ? x.before / total : 1 / state.length));
      left -= share;
      const next = new Map(x.months), frozen: Array<{ month: string; t: Typed }> = [];
      for (const cell of x.plan.months) if (cell.auto && cell.month < today.slice(0, 7) && cell.month !== month) {
        const v = x.annual!.basis === "amount" ? cell.amount : cell.units;
        if (v !== null) { const t = { basis: x.annual!.basis, value: r2(v) }; frozen.push({ month: cell.month, t }); next.set(cell.month, t); }
      }
      const t: Typed = { basis: "amount", value: share };
      if (x.annual && inBasis(t, x.annual.basis, x.p.price) === null) throw new TargetError(`لا يوجد سعر لـ ${x.p.name} في دفترة وهدفه السنوي بالوحدات — حدّد هدفه من جدول المنتجات`, 409);
      next.set(month, t);
      const after = planYear(year, x.annual, next, x.p.price);
      // no annual target yet, or the months now exceed it: the annual target becomes big enough for them
      const annual: Typed = !x.annual ? { basis: "amount", value: r2(after.distributed) } : after.over ? { basis: x.annual.basis, value: r2(x.annual.value - after.remainder) } : x.annual;
      const money = (a: Typed | null) => a ? convert(a, x.p.price).amount : null;
      // the month (or an automatic month squeezed by it) may not drop below what its clinics already carry
      const over = clinicsOver(x.plan, planYear(year, annual, next, x.p.price), x.clinics, annual.basis, x.p.price);
      changes.push({ product_id: x.p.id, name: x.p.name, before: r2(x.before), after: share, annual_before: money(x.annual), annual_after: money(annual) ?? 0, clinics_over: over });
      if (dry || (!x.annual && share === 0)) continue;
      if (over.length) throw new TargetError(`${x.p.name}: ${clinicsOverMsg(over, annual.basis)}`, 409);
      for (const r of [...frozen, { month, t }]) await c.query(`INSERT INTO sales_target_months(month, product_id, basis, value, set_by) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT (month, product_id) DO UPDATE SET basis=EXCLUDED.basis, value=EXCLUDED.value, set_by=EXCLUDED.set_by, updated_at=now()`, [`${r.month}-01`, x.p.id, r.t.basis, r.t.value, actor.id]);
      if (annual !== x.annual) {
        await c.query(`INSERT INTO sales_targets(year, product_id, basis, value, set_by) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT (year, product_id) DO UPDATE SET basis=EXCLUDED.basis, value=EXCLUDED.value, set_by=EXCLUDED.set_by, updated_at=now()`, [year, x.p.id, annual.basis, annual.value, actor.id]);
        // the annual target moved with the month: that is a new version of the year too
        await recordVersion(c, actor.id, "set_annual", year, x.p.id, yearSnap(x.annual, x.months, x.clinics), yearSnap(annual, next, x.clinics), `هدف ${who.name} لشهر ${month}: ارتفع الهدف السنوي ليستوعبه`);
      }
    }
    if (!dry) await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'set_rep_month_target','user',$2,$3)", [actor.id, rep, JSON.stringify({ month, amount, changes })]);
    return { rep_id: rep, name: who.name, month, amount, changes, saved: !dry };
  });
}
