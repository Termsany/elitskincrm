import { describe, expect, it } from "vitest";
import { startActions } from "@/lib/dash-health";

describe("startActions", () => {
  const base = { manager: false, reps: 3, withPlan: 1, pendingTotal: 0, insights: [], morning: null };
  it("shows missing plans; overdue money and pending decisions have their own place on the page", () => {
    const a = startActions({ ...base, pendingTotal: 2, insights: [{ tone: "blue", title: "x", text: "y", href: "/z" }] });
    expect(a.map(x => x.id)).toEqual(["plans"]);
    expect(a[0].run).toBe("remind");
  });
  it("never shows company money to a sales manager", () => {
    expect(startActions({ ...base, manager: true }).map(x => x.id)).toEqual(["plans"]);
    expect(startActions({ ...base }).some(x => x.id === "ar")).toBe(false);
  });
  it("is empty when nothing needs attention", () => {
    expect(startActions({ ...base, withPlan: 3 })).toEqual([]);
  });
});
