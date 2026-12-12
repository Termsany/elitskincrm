import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: {} }));
import { ruleInsights } from "@/lib/visit-insights";
import { areaOf, distribute } from "@/lib/auto-plan";
import { nextWeekStart, weekDays } from "@/lib/plan-week-core";

describe("visit note insights (rules)", () => {
  it("reads Arabic objections and a follow-up", () => {
    const i = ruleInsights("الطبيبة لم تجرب المنتج حتى الآن وعندها تحفظ على السعر، هترجعلي الأسبوع الجاي", "2026-11-08");
    expect(i.objections).toEqual(expect.arrayContaining(["price", "not_tried"]));
    expect(i.follow_up?.date).toBe("2026-11-15");
    expect(i.next).toBe("جهّز عرض سعر أو باقة");
  });
  it("reads English positives", () => {
    const i = ruleInsights("Dr will recommend arche and will try to come", "2026-11-08");
    expect(i.positives).toEqual(expect.arrayContaining(["recommend", "will_try"]));
    expect(i.sentiment).toBe("positive");
  });
  it("stays quiet on neutral notes", () => {
    const i = ruleInsights("تصوير اليوم", "2026-11-08");
    expect(i.objections).toEqual([]); expect(i.follow_up).toBeNull();
  });
});

describe("auto plan", () => {
  it("plans the next Sunday–Thursday", () => {
    expect(nextWeekStart("2026-11-12")).toBe("2026-11-15"); // Thursday → next Sunday
    expect(weekDays("2026-11-15")).toEqual(["2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"]);
  });
  it("keeps a clinic on one day and caps visits per day", () => {
    const c = (id: string, city: string, clinic: string) => ({ id, name: id, city, clinic, score: 80, reason: "" });
    const out = distribute([c("1", "Khobar", "X"), c("2", "Khobar", "X"), c("3", "Dammam", "Y"), c("4", "Dammam", "Y")], ["d1", "d2"], 2);
    const day = (id: string) => out.find(o => o.id === id)!.date;
    expect(day("1")).toBe(day("2")); expect(day("3")).toBe(day("4")); expect(day("1")).not.toBe(day("3"));
  });
  it("never puts two far areas on one day; Khobar and Dammam may share one", () => {
    const c = (id: string, city: string, score = 50) => ({ id, name: id, city, clinic: id, score, reason: "" });
    const out = distribute([c("1", "Al Ahsa"), c("2", "Jubail"), c("3", "الخبر", 90), c("4", "Dammam", 90), c("5", "حفر الباطن")], ["d1", "d2", "d3"], 8);
    const day = (id: string) => out.find(o => o.id === id)?.date;
    expect(day("3")).toBe("d1"); expect(day("4")).toBe("d1"); // the east metro first: its doctors weigh most
    expect(new Set([day("1"), day("2"), day("5")].filter(Boolean)).size).toBe([day("1"), day("2"), day("5")].filter(Boolean).length);
    expect(new Set(out.map(o => o.date)).size).toBe(3);
    for (const dte of ["d1", "d2", "d3"]) expect(new Set(out.filter(o => o.date === dte).map(o => areaOf(o.city))).size).toBe(1);
  });
  it("only uses the free slots of each day and drops what does not fit", () => {
    const c = (id: string, clinic: string) => ({ id, name: id, city: "Khobar", clinic, score: 50, reason: "" });
    const out = distribute([c("1", "X"), c("2", "Y"), c("3", "Z"), c("4", "W")], ["d1", "d2", "d3"], [0, 2, 1]);
    expect(out.map(o => o.date)).toEqual(["d2", "d2", "d3"]);
  });
});

