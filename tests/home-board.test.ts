import { describe, expect, it } from "vitest";
import { amountAr, homeSteps } from "@/lib/home-board-core";
import { homeNeeds } from "@/lib/dash-health";

const nb = (s: string) => s.replace(/\u00a0/g, " ");
/** The home's words and its next steps (the month itself is tests/home-tree.test.ts). */
describe("the month in words", () => {
  it("writes amounts the way they are said", () => {
    expect([900, 1000, 2000, 7000, 18_400, 1_200_000].map(n => nb(amountAr(n)))).toEqual(["ألف", "ألف", "ألفين", "7 آلاف", "18 ألف", "1.2 مليون"]);
    expect([300, 3400, 22_333].map(n => nb(amountAr(n, true)))).toEqual(["300", "3.4 ألف", "22.3 ألف"]);
  });
});
describe("the next step", () => {
  const needs = homeNeeds({ manager: false, reps: 4, withPlan: 2, pendingTotal: 3, morning: null, inbox: [{ key: "plans", noun: ["خطة", "خطط"], count: 1 }, { key: "orders", noun: ["طلب", "طلبات"], count: 2 }],
    insights: [{ id: "a-gap", tone: "amber", title: "أطباء فئة A", text: "", href: "/doctors?tab=insights" }] });
  const act = [{ rep_id: "f6f8c5a4-9c25-4e05-a744-396ba9b79079", name: "خالد", why: "نفّذ 4 من 10" }];
  it("puts a rep who needs him first, then plans, stopped customers, unnamed invoices and the rest", () => {
    const s = homeSteps({ needs, act, stopped: 3, lateA: 2, unnamed: 1 });
    expect(s.map(x => x.id)).toEqual(["rep-f6f8c5a4-9c25", "approve", "stopped", "unnamed", "plans", "decisions", "a-gap"]);
    expect(s.at(-1)).toMatchObject({ run: "kind", arg: "a", title: "طبيبان فئة A\u200F لم يُزارا" });
    // ids must pass the snooze route's own check, or «لاحقًا» would not be kept
    expect(s.every(x => /^[a-z0-9_-]{1,30}$/i.test(x.id))).toBe(true);
  });
  it("leaves the snoozed out, and keeps the doctors link when the list here is empty", () => {
    const s = homeSteps({ needs, act: [], stopped: 0, lateA: 0, unnamed: 0 }, ["plans"]);
    expect(s.map(x => x.id)).toEqual(["approve", "decisions", "a-gap"]);
    expect(s.at(-1)).toMatchObject({ href: "/doctors?tab=insights" });
  });
});
