import { describe, expect, it } from "vitest";
import { healthScore, startActions } from "@/lib/dash-health";

describe("healthScore", () => {
  it("weights the three signals and names the weakest", () => {
    const h = healthScore({ salesPct: 58, expectedPct: 27, coverage: [{ total: 10, visited: 5 }], quality: 88 });
    expect(h.chips.map(c => c.key)).toEqual(["sales", "visits", "quality"]);
    expect(h.weakest?.key).toBe("visits");
    expect(h.note).toContain("تغطية الأطباء");
    expect(h.score).toBe(Math.round(100 * 0.4 + 50 * 0.3 + 88 * 0.3));
  });
  it("skips missing signals instead of counting them as zero", () => {
    const h = healthScore({ salesPct: null, expectedPct: null, coverage: [], quality: 70 });
    expect(h.score).toBe(70);
    expect(h.chips).toHaveLength(1);
  });
  it("has no score without data", () => {
    expect(healthScore({ salesPct: null, expectedPct: null, coverage: [], quality: null }).score).toBeNull();
  });
});

describe("startActions", () => {
  const base = { manager: false, reps: 3, withPlan: 1, pendingTotal: 0, insights: [], morning: null };
  it("shows missing plans; overdue money and pending decisions have their own place on the page", () => {
    const a = startActions({ ...base, pendingTotal: 2, insights: [{ tone: "blue", title: "x", text: "y", href: "/z" }] });
    expect(a.map(x => x.id)).toEqual(["plans"]);
    expect(a[0].run).toBe("autoplan");
  });
  it("never shows company money to a sales manager", () => {
    expect(startActions({ ...base, manager: true }).map(x => x.id)).toEqual(["plans"]);
    expect(startActions({ ...base }).some(x => x.id === "ar")).toBe(false);
  });
  it("is empty when nothing needs attention", () => {
    expect(startActions({ ...base, withPlan: 3 })).toEqual([]);
  });
});
