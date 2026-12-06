import { describe, expect, it } from "vitest";
import { breakdown, change, closedMonthPeriods, growthPeriods, lyCovered, monthlyTrend, movers, total, yearBefore, type Fact } from "@/lib/growth-core";

describe("growth periods", () => {
  it("compares the same days a year earlier", () => {
    expect(yearBefore("2026-12-06")).toBe("2025-12-06");
    expect(yearBefore("2028-02-29")).toBe("2027-02-28");
    const [mtd, ytd, month] = growthPeriods("2026-12-06");
    expect(mtd).toEqual({ key: "mtd", cur: { from: "2026-12-01", to: "2026-12-06" }, ly: { from: "2025-12-01", to: "2025-12-06" } });
    expect(ytd).toEqual({ key: "ytd", cur: { from: "2026-01-01", to: "2026-12-06" }, ly: { from: "2025-01-01", to: "2025-12-06" } });
    expect(month).toEqual({ key: "month", cur: { from: "2026-11-01", to: "2026-11-30" }, ly: { from: "2025-11-01", to: "2025-11-30" } });
    expect(growthPeriods("2026-01-03")[2].cur).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });
  it("a closed month: the month and the year to its end", () => {
    const p = closedMonthPeriods("2028-02");
    expect(p.month.cur).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(p.month.ly).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(p.ytd.ly).toEqual({ from: "2027-01-01", to: "2027-02-28" });
  });
});

describe("comparisons with missing last-year data", () => {
  it("no Daftra data back to last year's start means no comparison, not +100%", () => {
    expect(lyCovered(null, { from: "2025-01-01", to: "2025-12-06" })).toBe(false);
    expect(lyCovered("2025-12-01", { from: "2025-01-01", to: "2025-12-06" })).toBe(false);
    expect(lyCovered("2025-12-01", { from: "2025-12-01", to: "2025-12-06" })).toBe(true);
    expect(change(500, null)).toEqual({ cur: 500, ly: null, diff: null, pct: null });
    expect(change(500, 0)).toEqual({ cur: 500, ly: 0, diff: 500, pct: null });
    expect(change(150, 100)).toEqual({ cur: 150, ly: 100, diff: 50, pct: 50 });
    expect(change(80, 100).pct).toBe(-20);
  });

  const facts: Fact[] = [
    { day: "2026-11-03", product: "A", rep: "r1", city: "الرياض", v: 300 },
    { day: "2026-11-20", product: "B", rep: "r2", city: "جدة", v: 50 },
    { day: "2025-11-04", product: "A", rep: "r1", city: "الرياض", v: 100 },
    { day: "2025-11-09", product: "B", rep: "r2", city: "جدة", v: 400 },
    { day: "2025-11-10", product: "C", rep: "r2", city: "جدة", v: 30 },
  ];
  const p = growthPeriods("2026-12-06")[2];
  it("breakdown: this period, last year and change, biggest change first (either way)", () => {
    expect(total(facts, p.cur)).toBe(350);
    const rows = breakdown(facts, p, f => f.product, true);
    expect(rows.map(r => r.key)).toEqual(["B", "A", "C"]);
    expect(rows[0]).toMatchObject({ cur: 50, ly: 400, diff: -350, pct: -88 });
    expect(rows[2]).toMatchObject({ cur: 0, ly: 30, diff: -30, pct: -100 });
    const m = movers(rows);
    expect(m.up.map(r => r.key)).toEqual(["A"]);
    expect(m.down.map(r => r.key)).toEqual(["B", "C"]);
  });
  it("without last year: rows by this period, no change, no movers", () => {
    const rows = breakdown(facts, p, f => f.city, false);
    expect(rows).toEqual([{ key: "الرياض", cur: 300, ly: null, diff: null, pct: null }, { key: "جدة", cur: 50, ly: null, diff: null, pct: null }]);
    expect(movers(rows)).toEqual({ up: [], down: [] });
  });
  it("monthly trend leaves out months ahead and months Daftra does not cover", () => {
    const t = monthlyTrend(new Map([["2026-01", 10], ["2025-12", 7]]), 2026, "2026-03-15", "2025-12-01");
    expect(t[0]).toEqual({ month: "2026-01", cur: 10, ly: null });
    expect(t[2]).toEqual({ month: "2026-03", cur: 0, ly: null });
    expect(t[3].cur).toBeNull();
    expect(t[11]).toEqual({ month: "2026-12", cur: null, ly: 7 });
  });
});
