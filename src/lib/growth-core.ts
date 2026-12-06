/**
 * Sales growth against last year (pure: no db import, shared by the sales page and the executive report).
 * Sales are daftra_sales_v values (net of refunds, excl. VAT). A period is compared with the same days a year earlier;
 * when Daftra data does not reach back to the start of that earlier period, there is no comparison (null), never a
 * misleading +100%.
 */
import { monthEnd, prevMonth } from "@/lib/targets-core";

export type Range = { from: string; to: string };
export type PeriodKey = "mtd" | "ytd" | "month";
export type GrowthPeriod = { key: PeriodKey; cur: Range; ly: Range };
/** One fact row: the sales of a day for a product, a rep and a city (empty strings for none). */
export type Fact = { day: string; product: string; rep: string; city: string; v: number };
export type Change = { cur: number; ly: number | null; diff: number | null; pct: number | null };
export type ChangeRow = Change & { key: string };

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Whole percent, rounded the same way up and down (−87.5 → −88, as +87.5 → +88). */
const roundAway = (x: number) => Math.sign(x) * Math.round(Math.abs(x)) || 0;

/** The same calendar day a year earlier (29 February becomes the 28th). */
export function yearBefore(d: string) {
  const y = Number(d.slice(0, 4)) - 1, m = d.slice(5, 7), day = Math.min(Number(d.slice(8, 10)), Number(monthEnd(`${y}-${m}`).slice(8, 10)));
  return `${y}-${m}-${String(day).padStart(2, "0")}`;
}
const shift = (r: Range): Range => ({ from: yearBefore(r.from), to: yearBefore(r.to) });
/** A whole month compared with the whole same month a year earlier (its last day may differ in February). */
const wholeMonth = (m: string): GrowthPeriod => { const ly = `${Number(m.slice(0, 4)) - 1}${m.slice(4)}`; return { key: "month", cur: { from: `${m}-01`, to: monthEnd(m) }, ly: { from: `${ly}-01`, to: monthEnd(ly) } }; };

/** The sales page's three comparisons on `today`: this month to date, the year to date and the last full month. */
export function growthPeriods(today: string): GrowthPeriod[] {
  const mtd = { from: `${today.slice(0, 7)}-01`, to: today }, ytd = { from: `${today.slice(0, 4)}-01-01`, to: today };
  return [{ key: "mtd", cur: mtd, ly: shift(mtd) }, { key: "ytd", cur: ytd, ly: shift(ytd) }, wholeMonth(prevMonth(today.slice(0, 7)))];
}
/** A closed month (the executive report): the month itself and the year to its last day, each against last year. */
export function closedMonthPeriods(month: string): { month: GrowthPeriod; ytd: GrowthPeriod } {
  const ytd = { from: `${month.slice(0, 4)}-01-01`, to: monthEnd(month) };
  return { month: wholeMonth(month), ytd: { key: "ytd", cur: ytd, ly: shift(ytd) } };
}

/** Last year can be compared only when Daftra data starts on or before the first day of last year's period. */
export const lyCovered = (dataStart: string | null, ly: Range) => !!dataStart && dataStart <= ly.from;

/** Value now against last year: difference and whole percent (null without last year, or when last year was 0). */
export function change(cur: number, ly: number | null): Change {
  if (ly === null) return { cur: r2(cur), ly: null, diff: null, pct: null };
  return { cur: r2(cur), ly: r2(ly), diff: r2(cur - ly), pct: ly > 0 ? roundAway((cur - ly) / ly * 100) : null };
}

const inRange = (d: string, r: Range) => d >= r.from && d <= r.to;
/** Total of the facts inside a range. */
export const total = (facts: Fact[], r: Range) => facts.reduce((s, f) => inRange(f.day, r) ? s + f.v : s, 0);

/**
 * Per key (product, rep or city): this period, last year and the change, sorted by the size of the change so the
 * biggest movers either way come first. Without last year the rows are sorted by this period.
 */
export function breakdown(facts: Fact[], p: GrowthPeriod, by: (f: Fact) => string, covered: boolean): ChangeRow[] {
  const cur = new Map<string, number>(), ly = new Map<string, number>();
  for (const f of facts) {
    if (inRange(f.day, p.cur)) cur.set(by(f), (cur.get(by(f)) ?? 0) + f.v);
    else if (covered && inRange(f.day, p.ly)) ly.set(by(f), (ly.get(by(f)) ?? 0) + f.v);
  }
  const keys = new Set([...cur.keys(), ...(covered ? ly.keys() : [])]);
  return [...keys].map(key => ({ key, ...change(cur.get(key) ?? 0, covered ? ly.get(key) ?? 0 : null) }))
    .filter(r => r.cur !== 0 || (r.ly ?? 0) !== 0)
    .sort((a, b) => covered ? Math.abs(b.diff!) - Math.abs(a.diff!) || b.cur - a.cur : b.cur - a.cur);
}

/** The biggest risers and fallers of a breakdown (n each); empty without last year. */
export function movers<T extends ChangeRow>(rows: T[], n = 3) {
  const withDiff = rows.filter(r => r.diff !== null);
  return {
    up: withDiff.filter(r => r.diff! > 0).sort((a, b) => b.diff! - a.diff!).slice(0, n),
    down: withDiff.filter(r => r.diff! < 0).sort((a, b) => a.diff! - b.diff!).slice(0, n),
  };
}

/** The year's months against the same months last year (null for a month still ahead, or before Daftra data starts). */
export function monthlyTrend(monthly: Map<string, number>, year: number, today: string, dataStart: string | null) {
  // a month counts only when Daftra data covers it from its first day
  const whole = (m: string) => !!dataStart && `${m}-01` >= dataStart;
  return Array.from({ length: 12 }, (_, i) => {
    const mm = String(i + 1).padStart(2, "0"), m = `${year}-${mm}`, l = `${year - 1}-${mm}`;
    return { month: m, cur: m > today.slice(0, 7) || !whole(m) ? null : r2(monthly.get(m) ?? 0), ly: whole(l) ? r2(monthly.get(l) ?? 0) : null };
  });
}

/** The first day of the facts window the sales page needs: 1 January of last year. */
export const factsFrom = (today: string) => `${Number(today.slice(0, 4)) - 1}-01-01`;
