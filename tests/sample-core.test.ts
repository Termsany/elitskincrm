import { describe, expect, it } from "vitest";
import { SAMPLE_WINDOW_DAYS, groupAttempts, judge, tally, takesWithoutOrder, type Judged } from "@/lib/sample-core";

const T = "2026-12-06";
const line = (day: string, units = 2, doctor_id = "d1") => ({ doctor_id, day, units });

describe("groupAttempts", () => {
  it("folds samples inside the first sample's window into one attempt, keyed by the first", () => {
    const a = groupAttempts([line("2026-10-20", 3, "d2"), line("2026-10-01", 2, "d1"), line("2026-10-31", 1, "d1")]);
    expect(a).toEqual([{ doctor_id: "d1", first: "2026-10-01", last: "2026-10-31", units: 6, samples: 3 }]);
  });
  it("does not slide the window: a sample after it opens a new attempt", () => {
    // day 90 (30 Aug) still joins the attempt of 1 Jun; day 91 opens a new one
    const a = groupAttempts([line("2026-06-01"), line("2026-07-15"), line("2026-08-30"), line("2026-08-31")]);
    expect(SAMPLE_WINDOW_DAYS).toBe(90);
    expect(a.map(x => [x.first, x.samples])).toEqual([["2026-06-01", 3], ["2026-08-31", 1]]);
  });
});

describe("judge", () => {
  const a = groupAttempts([line("2026-10-01", 4)])[0];
  it("converted: a purchase from the sample day up to 90 days after; sales are summed inside the window", () => {
    const j = judge(a, [{ day: "2026-10-01", value: 100 }, { day: "2026-12-30", value: 50 }, { day: "2026-12-31", value: 999 }], "2027-01-15");
    expect(j.status).toBe("converted");
    expect(j.sales).toBe(150);
  });
  it("existing: bought in the 90 days before the sample, whatever happens after", () => {
    expect(judge(a, [{ day: "2026-07-03", value: 10 }, { day: "2026-10-05", value: 10 }], T).status).toBe("existing");
    expect(judge(a, [{ day: "2026-07-02", value: 10 }], T).status).toBe("pending");
    expect(judge(a, [{ day: "2026-07-02", value: 10 }], "2026-12-31").status).toBe("lost");
  });
  it("pending inside the window with the days left, lost after it", () => {
    expect(judge(a, [], "2026-12-20")).toMatchObject({ status: "pending", days_left: 10 });
    expect(judge(a, [], "2026-12-30")).toMatchObject({ status: "pending", days_left: 0 });
    expect(judge(a, [], "2026-12-31").status).toBe("lost");
  });
  it("does not see purchases that have not happened yet", () => {
    expect(judge(a, [{ day: "2026-10-25", value: 10 }], "2026-10-20").status).toBe("pending");
  });
});

const j = (status: Judged["status"], units = 2, sales = 0): Judged => ({ doctor_id: "d1", first: "2026-10-01", last: "2026-10-01", units, samples: 1, status, days_left: null, sales });

describe("tally", () => {
  it("rates converted over decided attempts, leaving existing and pending out", () => {
    const t = tally([j("converted", 2, 300), j("lost"), j("lost"), j("pending"), j("existing", 5)]);
    expect(t).toMatchObject({ units: 13, attempts: 5, converted: 1, lost: 2, pending: 1, existing: 1, rate: 33, sales: 300 });
  });
  it("has no rate before anything is decided", () => {
    expect(tally([j("pending"), j("existing")]).rate).toBeNull();
  });
});

describe("takesWithoutOrder", () => {
  it("flags two lost attempts", () => {
    expect(takesWithoutOrder([j("lost"), j("lost")])).toBe(true);
    expect(takesWithoutOrder([j("lost"), j("pending")])).toBe(false);
  });
  it("flags many units with nothing converted, not when one converted or the clinic already buys", () => {
    expect(takesWithoutOrder([j("pending", 6), j("lost", 4)])).toBe(true);
    expect(takesWithoutOrder([j("pending", 6), j("converted", 6)])).toBe(false);
    expect(takesWithoutOrder([j("existing", 20)])).toBe(false);
  });
});
