import { describe, expect, it } from "vitest";
import { A_GAP, homeNeeds, NEEDS_SHOWN, startActions } from "@/lib/dash-health";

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

describe("homeNeeds", () => {
  const morning = { date: "2026-12-29", yesterday: "2026-12-28", visits: { idle: ["أ"] }, followupsToday: 2 } as never;
  const full = {
    manager: false, reps: 4, withPlan: 2, pendingTotal: 5, morning,
    insights: [{ id: A_GAP, tone: "amber", title: "فئة A", text: "", href: "/doctors?tab=insights" }, { tone: "red", title: "أحمر", text: "", href: "/visits" }],
    inbox: [{ key: "plans", noun: ["خطة", "خطط"] as const, count: 2 }, { key: "leave", noun: ["إجازة", "إجازات"] as const, count: 3 }],
  };
  it("orders plans, the red alert, missing plans, other decisions, class A, then the rest", () => {
    expect(homeNeeds(full).map(n => n.id)).toEqual(["approve", "red", "plans", "decisions", A_GAP, "idle", "fu"]);
    expect(homeNeeds(full).slice(0, NEEDS_SHOWN)).toHaveLength(3);
  });
  it("does not count the plans twice and names the other decisions", () => {
    const d = homeNeeds(full).find(n => n.id === "decisions")!;
    expect(d.title).toContain("3"); expect(d.sub).toBe("3 إجازات"); expect(d.href).toBe("/work#decisions");
    expect(homeNeeds({ ...full, pendingTotal: 2 }).some(n => n.id === "decisions")).toBe(false);
  });
  it("puts off suggestions only, never plans or decisions", () => {
    const all = homeNeeds(full).map(n => n.id);
    expect(homeNeeds(full, all).map(n => n.id)).toEqual(["approve", "decisions", A_GAP]);
    expect(homeNeeds(full).filter(n => !n.snooze).map(n => n.id)).toEqual(["approve", "decisions", A_GAP]);
  });
  it("is empty when nothing waits, and does not invent missing plans when their count is unknown", () => {
    const none = { ...full, withPlan: null, pendingTotal: 0, insights: [], morning: null, inbox: [] };
    expect(homeNeeds(none)).toEqual([]);
  });
});
