/**
 * The pure half of the one target model (no db import, so the client can use it while the user types).
 * lib/targets.ts loads the rows and applies these rules; nothing else converts or splits targets.
 *
 * Rules:
 * - A product's price is its selling price in Daftra, net of VAT. Without it a target stays in the basis it was typed in.
 * - Every typed target keeps the basis it was typed in (money or units) and its value; the other side is recomputed at the
 *   current price, so a price change moves only the converted side.
 * - A product's annual target is split over 12 months by its rep. A month he left empty takes an equal share of what is
 *   left of the annual target after the months he typed ("auto"), so the year always adds up to the annual target.
 *   The shares are whole halalas (hundredths of a unit on a units basis): 1,000 over 12 months is four months of 83.34
 *   and eight of 83.33, the earlier months taking the extra halala — never 12 × 83.33 = 999.96.
 * - A target in units without a Daftra price has no money side: its amount is null and the plan says `unpriced`.
 *   Nothing may read that as a zero target.
 * - Months are never more than the annual target, and a month's clinics never more than the month (checked on save).
 * - A rep may change the current month and later ones; earlier months are locked for him (the owner can still edit).
 */
export type Basis = "amount" | "units";
export type Typed = { basis: Basis; value: number };
/** Units of each product behind a figure that covers more than one product: a box and a kit are not one unit. */
export type UnitMix = Array<{ name: string; units: number }>;
/** `by` is set only when the figure covers more than one product; then `units` (their sum) is not to be shown. */
export type Both = { amount: number | null; units: number | null; by?: UnitMix };
/** Units per product name, summed, without the empty ones, largest first. */
export function unitMix(parts: Array<{ name: string; units: number | null }>): UnitMix {
  const m = new Map<string, number>();
  for (const x of parts) m.set(x.name, (m.get(x.name) ?? 0) + (x.units ?? 0));
  return [...m].map(([name, units]) => ({ name, units: Math.round(units * 100) / 100 })).filter(x => Math.abs(x.units) > 0.004).sort((a, b) => b.units - a.units || a.name.localeCompare(b.name));
}
/** The figure with its per-product units when it covers more than one product, else as it is. */
export function withMix(b: Both, parts: Array<{ name: string; units: number | null }>): Both {
  const by = unitMix(parts), out: Both = { amount: b.amount, units: b.units };
  if (by.length > 1) out.by = by;
  return out;
}
export type MonthCell = { month: string; typed: Typed | null; auto: boolean } & Both;
export type YearPlan = {
  annual: (Typed & Both) | null;
  months: MonthCell[];
  /** typed months, in the annual target's basis */
  distributed: number;
  /** annual − typed months, in the annual target's basis (negative = over) */
  remainder: number;
  over: boolean;
  /** what is left of the annual target when every month is typed and they add up to less: no month carries it */
  unallocated: number;
  /** a money side is missing because the product has no Daftra price (a units target, or months that can't be converted) */
  unpriced: boolean;
};

/** Money and unit tolerance on comparisons (a halala / a hundredth of a unit). */
export const EPS = 0.01;
const r2 = (n: number) => Math.round(n * 100) / 100;
export const isBasis = (v: unknown): v is Basis => v === "amount" || v === "units";

/** The typed value as money and units at `price` (null when that side needs a price we don't have). */
export function convert(t: Typed, price: number | null): Both {
  const p = price && price > 0 ? price : null;
  if (t.basis === "amount") return { amount: t.value, units: p ? t.value / p : null };
  return { amount: p ? r2(t.value * p) : null, units: t.value };
}
/** The typed value in basis `b` (null when that needs a price we don't have). */
export const inBasis = (t: Typed, b: Basis, price: number | null): number | null => b === "amount" ? convert(t, price).amount : convert(t, price).units;

export const monthsOf = (year: number) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
export const daysInMonth = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
export const monthEnd = (m: string) => `${m}-${String(daysInMonth(m)).padStart(2, "0")}`;
export const prevMonth = (m: string) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 2, 1)); return d.toISOString().slice(0, 7); };
export const addMonths = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };

/** Riyadh work week Sun–Thu. */
export const isWork = (d: string) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return w !== 5 && w !== 6; };
const nextDay = (d: string) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };
/** The last working day (Sun–Thu) before `d`: Sunday → Thursday. */
export const lastWorkDay = (d: string) => { let x = d; do { const t = new Date(`${x}T12:00:00Z`); t.setUTCDate(t.getUTCDate() - 1); x = t.toISOString().slice(0, 10); } while (!isWork(x)); return x; };
/** Working days (Sun–Thu, minus `off`) from `from` to `to`, inclusive. */
export function workDays(from: string, to: string, off: Set<string> = new Set()) {
  const out: string[] = [];
  for (let d = from; d <= to; d = nextDay(d)) if (isWork(d) && !off.has(d)) out.push(d);
  return out;
}

/** Past months are the rep's history: he edits the current month and later ones; the owner edits any month. */
export const monthLockedFor = (owner: boolean, month: string, today: string) => !owner && month < today.slice(0, 7);

/**
 * `total` in `n` parts of whole hundredths (halalas, or hundredths of a unit) that add up to it exactly: every part is
 * the equal share rounded down, and the first parts take one more hundredth each until nothing is left.
 */
export function splitEven(total: number, n: number): number[] {
  if (n <= 0) return [];
  const c = Math.max(0, Math.round(total * 100)), base = Math.floor(c / n), extra = c - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
}

/**
 * Splits a product's annual target over the year: typed months as typed, the rest share the remainder equally in whole
 * hundredths (splitEven), so the months add up to the annual target to the halala. On a units basis the units are
 * split that way and so is the money (the annual target at the price, less the typed months), each adding up on its own.
 */
export function planYear(year: number, annual: Typed | null, typed: Map<string, Typed>, price: number | null): YearPlan {
  const months = monthsOf(year);
  const b: Basis = annual?.basis ?? "amount";
  const p = price && price > 0 ? price : null;
  let distributed = 0, typedMoney: number | null = 0, unpriced = !!annual && annual.basis === "units" && !p;
  const unset = months.filter(m => !typed.has(m));
  for (const m of months) {
    const t = typed.get(m); if (!t) continue;
    const v = inBasis(t, b, p), a = convert(t, p).amount;
    if (v === null || a === null) unpriced = true;
    distributed += v ?? 0;
    typedMoney = typedMoney === null || a === null ? null : typedMoney + a;
  }
  const remainder = (annual?.value ?? 0) - distributed;
  const open = annual && remainder > 0 ? remainder : 0;
  const shares = splitEven(open, unset.length);
  // the other side of the automatic months: derived from the money share, or (units basis) the money left split the same way
  const annualMoney = annual ? convert(annual, p).amount : null;
  const money = b === "units" ? (annualMoney === null || typedMoney === null ? null : splitEven(open > 0 ? annualMoney - typedMoney : 0, unset.length)) : shares;
  const auto = new Map(unset.map((m, i): [string, Both] => [m, b === "amount" ? convert({ basis: b, value: shares[i] }, p) : { amount: money ? money[i] : null, units: shares[i] }]));
  return {
    annual: annual ? { ...annual, ...convert(annual, p) } : null,
    months: months.map(m => { const t = typed.get(m); return t ? { month: m, typed: t, auto: false, ...convert(t, p) } : { month: m, typed: null, auto: !!annual, ...auto.get(m)! }; }),
    distributed: r2(distributed), remainder: r2(remainder), over: remainder < -EPS,
    unallocated: annual && !unset.length && remainder > EPS ? r2(remainder) : 0, unpriced,
  };
}

/** Sum of typed rows in basis `b`; null when one of them can't be converted. */
export function sumIn(rows: Typed[], b: Basis, price: number | null): number | null {
  let s = 0;
  for (const t of rows) { const v = inBasis(t, b, price); if (v === null) return null; s += v; }
  return r2(s);
}

/** Achievement figures for a period: shortfall and percentage from a target and the sales so far. */
export function gap(target: number | null, sales: number) {
  const t = target ?? 0;
  return { gap: r2(t - sales), pct: t > 0 ? Math.round(sales / t * 100) : null };
}
