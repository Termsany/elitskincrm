import { describe, expect, it } from "vitest";
import { heroOf, needsOf, rowState, type NeedInput, type Waiting } from "@/lib/rep-home";

const p = (doctor_id: string, done = false) => ({ id: `pi-${doctor_id}`, doctor_id, done });
const w = (doctor_id: string, at: string, key = `k-${doctor_id}`): Waiting => ({ key, doctor_id, doctor: `د. ${doctor_id}`, at });

describe("plan row state (rowState)", () => {
  it("done wins over an open check-in; a check-in alone is waiting; otherwise not yet", () => {
    const ids = new Set(["b", "c"]);
    expect(rowState(p("a", true), ids)).toBe("done");
    expect(rowState(p("b", true), ids)).toBe("done");
    expect(rowState(p("c"), ids)).toBe("waiting");
    expect(rowState(p("d"), ids)).toBe("todo");
  });
});

describe("the top card (heroOf)", () => {
  it("an open check-in comes first, the oldest one, even outside the plan", () => {
    const h = heroOf([p("a")], [w("x", "2026-12-08T09:30:00Z"), w("y", "2026-12-08T08:10:00Z")]);
    expect(h).toEqual({ kind: "complete", w: expect.objectContaining({ doctor_id: "y" }) });
  });
  it("else the next plan doctor in plan order, skipping done ones", () => {
    expect(heroOf([p("a", true), p("b"), p("c")], [])).toEqual({ kind: "next", item: p("b") });
  });
  it("all done is «done»; no plan is «none»", () => {
    expect(heroOf([p("a", true), p("b", true)], [])).toEqual({ kind: "done" });
    expect(heroOf([], [])).toEqual({ kind: "none" });
  });
});

const base: NeedInput = { weekday: 1, waiting: [], plan: [], tasks: { late: 0, today: 0, first: null }, followups: 0, custody: 0, request: null, coaching: null, lateA: 0, nextWeek: null };
const keys = (x: Partial<NeedInput>) => needsOf({ ...base, ...x }).map(n => n.key);

describe("«مطلوب منك» (needsOf)", () => {
  it("nothing to do: nothing shown", () => {
    expect(needsOf(base)).toEqual([]);
  });
  it("a check-in outside the plan that the top card does not show; plan ones and the top one are not repeated", () => {
    const waiting = [w("top", "2026-12-08T08:00:00Z"), w("plan", "2026-12-08T09:00:00Z"), w("extra", "2026-12-08T10:00:00Z")];
    const n = needsOf({ ...base, waiting, plan: [p("plan")] });
    expect(n).toEqual([{ key: "w:k-extra", label: "أكمل زيارة د. extra", tone: "warn", href: "/visits/new?doctorId=extra" }]);
  });
  it("tasks: late and due today; a single task shows its title", () => {
    expect(needsOf({ ...base, tasks: { late: 1, today: 0, first: "تحديث بيانات العيادة" } })[0]).toMatchObject({ key: "tasks-late", label: "مهمة متأخرة: تحديث بيانات العيادة", tone: "bad", href: "/work" });
    expect(needsOf({ ...base, tasks: { late: 2, today: 3, first: "x" } }).map(n => n.label)).toEqual(["مهمتان متأخرتان", "3 مهام مستحقة اليوم"]);
  });
  it("custody, a request sent back for information (HR or not), coaching, follow-ups, class A late — each to its page", () => {
    const n = needsOf({ ...base, custody: 2, request: { id: "r1", hr: true }, coaching: "c1", followups: 1, lateA: 3 });
    expect(n.map(x => [x.key, x.href])).toEqual([
      ["followups", "/visits"], ["custody", "/custody"], ["request", "/work?hr=r1#hr"], ["late-a", "/doctors?tag=a_late"], ["coaching", "/coaching/c1"],
    ]);
    expect(n.find(x => x.key === "late-a")!.label).toBe("3 أطباء فئة A دون زيارة منذ 14 يومًا");
    expect(needsOf({ ...base, lateA: 2 })[0].label).toBe("طبيبان فئة A دون زيارة منذ 14 يومًا");
    expect(needsOf({ ...base, request: { id: "r2", hr: false } })[0].href).toBe("/requests?request=r2");
  });
  it("next week: a draft is always shown; no plan only from Wednesday to Saturday, as a draft action", () => {
    expect(needsOf({ ...base, nextWeek: { id: "p1", status: "draft" } })[0]).toMatchObject({ key: "week", href: "/plans?planId=p1" });
    expect(keys({ nextWeek: { id: "p1", status: "pending" }, weekday: 4 })).toEqual([]);
    expect(keys({ weekday: 2 })).toEqual([]);
    for (const weekday of [3, 4, 5, 6]) expect(needsOf({ ...base, weekday })[0]).toMatchObject({ key: "week", action: "draft-week" });
  });
});
