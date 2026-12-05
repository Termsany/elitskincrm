import { describe, expect, it } from "vitest";
import { classProgress, coverageSummary, currentWeekStart, dueDoctors, excusedIds, fullWeek, isClosedDay, nextWeekStart, pace, planChecks, weekDays, type DueSource } from "@/lib/plan-week-core";

describe("plan week", () => {
  it("week starts Sunday; Fri/Sat show the coming week", () => {
    expect(currentWeekStart("2026-11-10")).toBe("2026-11-08"); // Tue
    expect(currentWeekStart("2026-11-13")).toBe("2026-11-15"); // Fri
    expect(weekDays("2026-11-08")).toEqual(["2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"]);
  });
  it("Friday and Saturday are closed; a week runs Sunday to Saturday", () => {
    expect(["2026-12-04", "2026-12-05", "2026-12-06"].map(isClosedDay)).toEqual([true, true, false]);
    expect(fullWeek("2026-12-06")).toHaveLength(7);
    expect(fullWeek("2026-12-06")[6]).toBe("2026-12-12");
    expect(nextWeekStart("2026-12-05")).toBe("2026-12-06"); // Saturday → tomorrow
    expect(nextWeekStart("2026-12-08")).toBe("2026-12-13");
  });
  it("pace counts what is due so far and projects the week", () => {
    const p = pace([{ date: "2026-11-08", done: true }, { date: "2026-11-08", done: false }, { date: "2026-11-10", done: false }, { date: "2026-11-11", done: false }], "2026-11-10");
    expect(p).toMatchObject({ done: 1, missed: 1, planned: 4, rate: 50, projected: 2, label: "risk" });
    expect(pace([], "2026-11-10").label).toBe("none");
  });
  it("plan checks flag missing A, repeated C, empty days and duplicates", () => {
    const days = ["2026-11-08", "2026-11-09"];
    const c = planChecks([{ doctor_id: "a", date: "2026-11-08", cls: "A" }, { doctor_id: "c", date: "2026-11-08", cls: "C" }, { doctor_id: "c", date: "2026-11-08", cls: "C" }], days, 3);
    expect(c.map(x => `${x.ok ? "✓" : "!"}${x.text}`)).toEqual(["!أطباء A 1/3", "!1 أطباء C متكررون", "!الاثنين فارغ", "!طبيب متكرر في اليوم نفسه"]);
  });
  it("office time excuses its share of the day's plan and drops it from pace", () => {
    const items = ["a", "b", "c", "d"].map((id, i) => ({ id, date: "2026-11-08", done: i === 0 }));
    expect([...excusedIds(items, { "2026-11-08": 240 }, "2026-11-10")]).toEqual(["b", "c"]); // half day → 2 of 4
    expect(excusedIds(items, { "2026-11-08": 480 }, "2026-11-10").size).toBe(3);             // full day → every not-done one
    expect(excusedIds(items, { "2026-11-12": 480 }, "2026-11-10").size).toBe(0);             // future days untouched
    const p = pace(items.map(i => ({ ...i, excused: i.id === "b" || i.id === "c" })), "2026-11-10");
    expect(p).toMatchObject({ done: 1, missed: 1, planned: 2, excused: 2 });
  });
});

const doc = (id: string, cls: string | null, score: number, o: Partial<DueSource> = {}): DueSource => ({ id, name: id, clinic_name: null, city: null, classification: cls, last_visit: null, paused: false,
  prio: { score, reason: "", icon: "", tone: "slate" }, ...o });
const F = { A: 4, B: 2, C: 1 };

describe("doctors due this month (per rep)", () => {
  it("keeps doctors short of their class requirement, in priority order, skipping paused ones", () => {
    const rows = [doc("a1", "A", 10), doc("b1", "B", 50), doc("c1", "C", 50), doc("c2", "c", 5), doc("p", "A", 99, { paused: true })];
    const done = new Map([["b1", 2], ["a1", 1]]);
    const due = dueDoctors(rows, done, F, new Map([["c2", "2026-12-08"]]));
    expect(due.map(d => d.doctor_id)).toEqual(["c1", "a1", "c2"]); // b1 is done (2/2); ties on score go to the class
    expect(due.find(d => d.doctor_id === "a1")).toMatchObject({ done: 1, required: 4, cls: "A" });
    expect(due.find(d => d.doctor_id === "c2")!.planned).toBe("2026-12-08");
  });
  it("on equal priority the doctor furthest behind comes first", () => {
    const due = dueDoctors([doc("b", "B", 20), doc("a", "A", 20)], new Map([["a", 3]]), F, new Map());
    expect(due.map(d => d.doctor_id)).toEqual(["b", "a"]);
  });
  it("class progress caps extra visits at the requirement and counts unclassified as C", () => {
    const rows = [{ id: "a", classification: "A", paused: false }, { id: "x", classification: null, paused: false }, { id: "p", classification: "B", paused: true }];
    expect(classProgress(rows, new Map([["a", 6], ["x", 1]]), F)).toEqual([
      { cls: "A", doctors: 1, required: 4, done: 4 }, { cls: "B", doctors: 0, required: 0, done: 0 }, { cls: "C", doctors: 1, required: 1, done: 1 }]);
  });
});

describe("team coverage", () => {
  it("counts per rep per doctor and flags reps behind the prorated requirement", () => {
    const rows = [
      { rep_id: "r1", doctor_id: "a", cls: "A", n: 1 }, { rep_id: "r2", doctor_id: "a", cls: "A", n: 3 },
      { rep_id: "r1", doctor_id: "c", cls: "C", n: 0 }, { rep_id: "r2", doctor_id: "c", cls: "C", n: 0 },
    ];
    const s = coverageSummary(rows, F, 0.5); // half the month: A needs 2 by now, C needs 0
    expect(s.reps.get("r1")!.classes[0]).toEqual({ cls: "A", doctors: 1, required: 4, done: 1, behind: 1 });
    expect(s.reps.get("r2")!).toMatchObject({ required: 5, done: 3 });
    expect(s.doctors.map(d => [d.id, d.visits, d.behind])).toEqual([["a", 4, 1], ["c", 0, 0]]);
    expect(s.doctors[0].byRep).toEqual({ r1: 1, r2: 3 });
  });
});

