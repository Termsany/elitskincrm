import { coverageSummary } from "@/lib/plan-week-core";
import { addMonths } from "@/lib/targets-core";

/** A month's doctor coverage as totals only: visits done of the visits required, for all reps and for each class. */
export type CoverageTotals = { month: string; end: string; required: number; done: number; pct: number | null; classes: Array<{ cls: string; required: number; done: number; pct: number | null }> };
type Row = Parameters<typeof coverageSummary>[0][number];

const lastDay = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
const pct = (done: number, required: number) => required > 0 ? Math.round(done / required * 1000) / 10 : null;

/** The same rule as the «التغطية» board (coverageSummary), added up over the reps. No doctor or rep is named. Pure. */
export function coverageTotals(rows: Row[], freq: Record<string, number>, month: string, end: string): CoverageTotals {
  const reps = [...coverageSummary(rows, freq, 1).reps.values()];
  const classes = ["A", "B", "C"].map(cls => {
    const c = reps.flatMap(r => r.classes.filter(x => x.cls === cls)), required = c.reduce((t, x) => t + x.required, 0), done = c.reduce((t, x) => t + x.done, 0);
    return { cls, required, done, pct: pct(done, required) };
  });
  const required = classes.reduce((t, c) => t + c.required, 0), done = classes.reduce((t, c) => t + c.done, 0);
  return { month, end, required, done, pct: pct(done, required), classes };
}

/**
 * The spans «المالية» asks for: this month to today, last month to the same day (so half a month is never set against a
 * whole one), and the last six closed months. Pure.
 */
export function coverageSpans(today: string) {
  const cur = today.slice(0, 7), prev = addMonths(cur, -1), day = Math.min(Number(today.slice(8, 10)), lastDay(prev));
  return {
    current: { month: cur, end: today },
    previous: { month: prev, end: `${prev}-${String(day).padStart(2, "0")}` },
    closed: Array.from({ length: 6 }, (_, i) => addMonths(cur, i - 6)).map(month => ({ month, end: `${month}-${String(lastDay(month)).padStart(2, "0")}` })),
  };
}
