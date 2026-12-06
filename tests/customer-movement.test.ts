import { describe, expect, it } from "vitest";
import { classify, concentration, isActive, movement, movementReliable, purchaseDays } from "@/lib/customer-movement";
import { addDays } from "@/lib/fmt";

describe("customer movement definitions", () => {
  it("active means a purchase within the 90 days ending on the day", () => {
    expect(isActive(["2026-01-10"], "2026-01-10")).toBe(true);
    expect(isActive(["2026-01-10"], "2026-04-09")).toBe(true); // day 89
    expect(isActive(["2026-01-10"], "2026-04-10")).toBe(false); // day 90: no longer active
    expect(isActive(["2026-01-10"], "2026-01-09")).toBe(false);
  });

  it("new: the first purchase ever falls in the month; a later purchase in the same month changes nothing", () => {
    expect(classify(["2026-03-02", "2026-03-20"], "2026-03", "2026-12-31")).toEqual({ new: true, returned: false, lost: false });
    expect(classify(["2026-02-27", "2026-03-02"], "2026-03", "2026-12-31").new).toBe(false);
  });

  it("returned: a purchase more than 90 days after the previous one, and never at the same time as new", () => {
    expect(classify(["2025-11-01", "2026-03-05"], "2026-03", "2026-12-31").returned).toBe(true);
    expect(classify(["2026-01-01", "2026-04-01"], "2026-04", "2026-12-31").returned).toBe(false); // exactly 90 days: still a regular
    expect(classify(["2026-01-01", "2026-04-02"], "2026-04", "2026-12-31")).toEqual({ new: false, returned: true, lost: true }); // lapsed on 1 Apr, back on 2 Apr
  });

  it("lost: the month in which 90 days pass after the last purchase with nothing since", () => {
    expect(classify(["2026-01-15"], "2026-04", "2026-12-31").lost).toBe(true); // 15 Jan + 90 = 15 Apr
    expect(classify(["2026-01-15"], "2026-03", "2026-12-31").lost).toBe(false);
    expect(classify(["2026-01-15", "2026-03-01"], "2026-04", "2026-12-31").lost).toBe(false); // bought again in time
    // a lapse later in the current month is not counted before it happens
    expect(classify(["2026-09-20"], "2026-12", "2026-12-10").lost).toBe(false); // lapses on 19 Dec
    expect(classify(["2026-09-20"], "2026-12", "2026-12-19").lost).toBe(true);
  });

  it("net = new + returned − lost equals the change in active customers over the month", () => {
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const rows: Array<{ client: string; day: string; v: number }> = [];
    for (let c = 0; c < 120; c++) {
      let d = addDays("2025-01-01", Math.floor(rand() * 500));
      while (d < "2026-12-31") { rows.push({ client: `c${c}`, day: d, v: 100 }); d = addDays(d, 5 + Math.floor(rand() * 200)); }
    }
    const p = purchaseDays(rows);
    for (const m of ["2025-08", "2025-12", "2026-02", "2026-06", "2026-11"]) {
      const mv = movement(p, m, "2026-12-31");
      expect(mv.net, m).toBe(mv.active - mv.activeBefore);
    }
  });

  it("purchase days ignore days without positive sales and are sorted and distinct", () => {
    const p = purchaseDays([{ client: "a", day: "2026-02-01", v: 10 }, { client: "a", day: "2026-01-01", v: 5 }, { client: "a", day: "2026-01-01", v: 5 }, { client: "b", day: "2026-01-01", v: 0 }]);
    expect(p.get("a")).toEqual(["2026-01-01", "2026-02-01"]);
    expect(p.has("b")).toBe(false);
  });

  it("concentration: share of the top 10 and of the largest customer", () => {
    expect(concentration([])).toEqual({ top10: null, top1: null, total: 0, customers: 0 });
    const c = concentration([50, ...Array(14).fill(10), 0]);
    expect(c).toEqual({ top10: Math.round(140 / 190 * 100), top1: Math.round(50 / 190 * 100), total: 190, customers: 15 });
  });

  it("is reliable only after 90 days of Daftra history", () => {
    expect(movementReliable(null, "2026-05")).toBe(false);
    expect(movementReliable("2026-01-01", "2026-03")).toBe(false);
    expect(movementReliable("2026-01-01", "2026-04")).toBe(true);
  });
});
