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
 * - Months are never more than the annual target, and a month's clinics never more than the month (checked on save).
 * - A rep may change the current month and later ones; earlier months are locked for him (the owner can still edit).
 */
export type Basis = "amount" | "units";
export type Typed = { basis: Basis; value: number };
export type Both = { amount: number | null; units: number | null };
export type MonthCell = { month: string; typed: Typed | null; auto: boolean } & Both;
export type YearPlan = {
  annual: (Typed & Both) | null;
  months: MonthCell[];
  /** typed months, in the annual target's basis */
  distributed: number;
  /** annual − typed months, in the annual target's basis (negative = over) */
  remainder: number;
  over: boolean;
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

/** Splits a product's annual target over the year: typed months as typed, the rest share the remainder equally. */
export function planYear(year: number, annual: Typed | null, typed: Map<string, Typed>, price: number | null): YearPlan {
  const months = monthsOf(year);
  const b: Basis = annual?.basis ?? "amount";
  let distributed = 0;
  const unset = months.filter(m => !typed.has(m));
  for (const m of months) { const t = typed.get(m); if (t) distributed += inBasis(t, b, price) ?? 0; }
  const remainder = (annual?.value ?? 0) - distributed;
  const share = annual && unset.length ? Math.max(0, remainder) / unset.length : 0;
  return {
    annual: annual ? { ...annual, ...convert(annual, price) } : null,
    months: months.map(m => { const t = typed.get(m); return t ? { month: m, typed: t, auto: false, ...convert(t, price) } : { month: m, typed: null, auto: !!annual, ...convert({ basis: b, value: share }, price) }; }),
    distributed: r2(distributed), remainder: r2(remainder), over: remainder < -EPS,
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
