import { describe, expect, it } from "vitest";
import { advice, amountAr, barPos, endAt, endNote, gapOf, headline, homeSteps, lastPlanDays, paceOf } from "@/lib/home-board-core";
import { homeNeeds } from "@/lib/dash-health";
import { planDays } from "@/lib/team-board-core";

const nb = (s: string) => s.replace(/\u00a0/g, " ");
const V = ["متأخر", "سابق"] as const;
/** The merged home: one sentence, one next step, one board. */
describe("the month in words", () => {
  const line = { sold: 268_000, target: 500_000, due: 285_700, projected: 469_000 };
  it("says how far from today's plan, and calls a gap under 1% on plan", () => {
    expect(nb(headline("المبيعات", line, ["متأخرة", "سابقة"]))).toBe("المبيعات متأخرة 18 ألف ريال عن خطة اليوم");
    expect(nb(headline("إسلام", { ...line, sold: 294_000 }, V))).toBe("إسلام سابق خطة اليوم بـ 8 آلاف ريال");
    expect(headline("هند", { ...line, sold: 284_000 }, V)).toBe("هند على خطة اليوم");
    expect(gapOf({ ...line, target: 0 })).toBeNull();
    expect(headline("هند", { ...line, target: 0 }, V)).toContain("ولا هدف مسجل");
  });
  it("names the furthest behind and what each day must bring", () => {
    const t = nb(advice(line, 9, [{ name: "خالد", line: { sold: 41_000, target: 105_000, due: 60_000, projected: 71_750 } }, { name: "هند", line: { sold: 96_000, target: 168_000, due: 96_000, projected: 168_000 } }]));
    expect(t).toBe("أكبر تأخير عند خالد: 19 ألف. الوصول للهدف يحتاج 25.8 ألف كل يوم عمل، والمتوسط الآن 22.3 ألف.");
    expect(advice({ ...line, sold: 510_000 }, 9, [])).toBe("هدف الشهر تحقق.");
    expect(nb(advice(line, 0, []))).toBe("انتهت أيام العمل، والباقي على الهدف 232 ألف.");
  });
  it("writes amounts the way they are said", () => {
    expect([900, 1000, 2000, 7000, 18_400, 1_200_000].map(n => nb(amountAr(n)))).toEqual(["ألف", "ألف", "ألفين", "7 آلاف", "18 ألف", "1.2 مليون"]);
    expect([300, 3400, 22_333].map(n => nb(amountAr(n, true)))).toEqual(["300", "3.4 ألف", "22.3 ألف"]);
  });
});
describe("what if", () => {
  const l = { sold: 41_000, target: 105_000, due: 60_000, projected: 71_750 };
  it("starts from the server's projection and reaches the target at the needed pace", () => {
    const p = paceOf(l, 9)!;
    expect(endAt(l, p.base, 9)).toBeCloseTo(71_750); expect(endAt(l, p.need, 9)).toBeCloseTo(105_000);
    expect(endNote(105_000, 105_000)).toBe("يصل للهدف"); expect(nb(endNote(71_750, 105_000))).toBe("أقل من الهدف بـ 33 ألف");
  });
  it("has nothing to try once the working days are over or without a projection", () => {
    expect(paceOf(l, 0)).toBeNull(); expect(paceOf({ ...l, projected: null }, 9)).toBeNull();
  });
  it("keeps every bar inside its track", () => { expect(barPos(400, 100)).toBe(100); expect(barPos(-5, 100)).toBe(0); expect(barPos(5, 0)).toBe(0); });
});
it("draws the last two plan days up to today, the same for every rep", () => {
  const a = { days: planDays([{ day: "2027-01-17", fate: "on_day" }, { day: "2027-01-18", fate: "open" }, { day: "2027-01-19", fate: "open" }]) }, b = { days: planDays([{ day: "2027-01-17", fate: "missed" }, { day: "2027-01-17", fate: "on_day" }]) };
  expect(lastPlanDays([a, b], "2027-01-18")).toEqual(["2027-01-17", "2027-01-18"]);
  expect(b.days).toEqual([{ day: "2027-01-17", fates: ["on_day", "missed"] }]);
  expect(lastPlanDays([], "2027-01-18")).toEqual([]);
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
