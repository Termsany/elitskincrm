import { describe, expect, it } from "vitest";
import { monthNeed, monthWork, paceSeries } from "@/lib/home-core";

describe("the home's month figures", () => {
  it("counts Sun–Thu working days", () => {
    expect(monthWork("2026-12", "2026-12-29")).toEqual({ total: 23, passed: 21, left: 2 });
  });
  it("splits what is missing over the days left, and gives none after the last one", () => {
    expect(monthNeed({ sold: 80, target: 100 }, 2)).toEqual({ remaining: 20, perDay: 10 });
    expect(monthNeed({ sold: 80, target: 100 }, 0)).toEqual({ remaining: 20, perDay: null });
    expect(monthNeed({ sold: 120, target: 100 }, 2)).toEqual({ remaining: 0, perDay: 0 });
  });
});

describe("paceSeries", () => {
  const daily = Array.from({ length: 31 }, (_, i) => i < 10 ? 10 : 0);
  const s = paceSeries({ today: "2026-12-10", daily, sold: 103, projected: 300, target: 230 });
  it("ends today on the card's figure and the projection on the page's projection", () => {
    expect(s.actual.at(-1)).toEqual([10, 103]); expect(s.projected[0]).toEqual([10, 103]); expect(s.projected.at(-1)).toEqual([31, 300]);
  });
  it("spreads the target over working days only: flat on Friday and Saturday, whole at the end", () => {
    const at = (d: number) => s.goal.find(p => p[0] === d)![1];
    expect(at(4)).toBe(at(3)); expect(at(5)).toBe(at(3)); expect(at(6)).toBeGreaterThan(at(5)); expect(at(31)).toBe(230);
  });
  it("draws no target line without a target and no projection without one", () => {
    const n = paceSeries({ today: "2026-12-10", daily, sold: 100, projected: null, target: 0 });
    expect(n.goal).toEqual([]); expect(n.projected).toEqual([]);
  });
});
