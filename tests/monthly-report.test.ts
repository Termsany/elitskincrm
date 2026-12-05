import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { classCoverage, defaultReportMonth, expenseRollup, monthlyNotifications, parseReportMonth, reportAccess, reportEnd, salesSummary } from "@/lib/monthly-report-core";
import { followupCounts } from "@/lib/monthly-report";

const REP = "0319068a-3718-4b09-abb4-e265c05e2b63", OTHER = "50c2ddfe-a824-4b9c-8d5f-bb7aec6df1ad";

describe("monthly report access", () => {
  it("a rep only ever sees himself, whatever rep is asked for", () => {
    expect(reportAccess({ id: REP, role: "sales_rep" }, OTHER)).toEqual({ ok: true, self: true, repId: REP });
    expect(reportAccess({ id: REP, role: "sales_rep" }, null)).toEqual({ ok: true, self: true, repId: REP });
  });
  it("an admin (incl. the sales manager, reported as admin) may pick any rep; a bad id means the default rep", () => {
    expect(reportAccess({ id: "a", role: "admin" }, OTHER)).toEqual({ ok: true, self: false, repId: OTHER });
    expect(reportAccess({ id: "a", role: "admin" }, "x' OR 1=1")).toEqual({ ok: true, self: false, repId: null });
  });
  it("refuses any other role (e.g. a sales manager on a denied path)", () => {
    expect(reportAccess({ id: "m", role: "sales_manager" }, OTHER)).toEqual({ ok: false });
  });
});

describe("report month", () => {
  it("defaults to the previous month, across the year boundary", () => {
    expect(defaultReportMonth("2026-12-04")).toBe("2026-11");
    expect(defaultReportMonth("2027-01-01")).toBe("2026-12");
  });
  it("accepts a past or the current month, never a future or malformed one", () => {
    expect(parseReportMonth("2026-03", "2026-12-04")).toBe("2026-03");
    expect(parseReportMonth("2026-12", "2026-12-04")).toBe("2026-12");
    expect(parseReportMonth("2027-01", "2026-12-04")).toBe("2026-11");
    expect(parseReportMonth("2026-13", "2026-12-04")).toBe("2026-11");
    expect(parseReportMonth(undefined, "2026-12-04")).toBe("2026-11");
  });
  it("ends on the month's last day, or today while it runs", () => {
    expect(reportEnd("2026-02", "2026-12-04")).toBe("2026-02-28");
    expect(reportEnd("2026-12", "2026-12-04")).toBe("2026-12-04");
  });
});

describe("roll-ups", () => {
  it("counts doctors seen by class with a total", () => {
    const c = classCoverage([{ cls: "A", n: 2 }, { cls: "A", n: 0 }, { cls: "B", n: 1 }, { cls: null, n: 0 }, { cls: "c", n: 0 }]);
    expect(c).toEqual([
      { cls: "A", total: 2, seen: 1, pct: 50 }, { cls: "B", total: 1, seen: 1, pct: 100 }, { cls: "C", total: 1, seen: 0, pct: 0 },
      { cls: "—", total: 1, seen: 0, pct: 0 }, { cls: "all", total: 5, seen: 2, pct: 40 },
    ]);
  });
  it("splits expense claims into approved (incl. paid), rejected and pending per category", () => {
    const e = expenseRollup([
      { category: "وقود", status: "approved", amount: 100, n: 2 }, { category: "وقود", status: "reimbursed", amount: 50, n: 1 },
      { category: "وقود", status: "rejected", amount: 30, n: 1 }, { category: "ضيافة", status: "pending", amount: 400, n: 1 },
    ]);
    expect(e.lines[0]).toEqual({ category: "ضيافة", submitted: 400, approved: 0, rejected: 0, pending: 400, count: 1 });
    expect(e.lines[1]).toEqual({ category: "وقود", submitted: 180, approved: 150, rejected: 30, pending: 0, count: 4 });
    expect(e.total).toMatchObject({ submitted: 580, approved: 150, rejected: 30, pending: 400, count: 5 });
  });
  it("compares the month with its target and last month; year to date only over months that have a target", () => {
    const s = salesSummary("2026-03", { "2025-12": 9, "2026-01": 1000, "2026-02": 2000, "2026-03": 1500, "2026-04": 99 }, { "2026-02": 2000, "2026-03": 3000, "2026-04": 5000 });
    expect(s).toEqual({ actual: 1500, target: 3000, pct: 50, prev: 2000, change: -25, ytd: 4500, ytdTarget: 5000, ytdOnTarget: 3500, ytdPct: 70, targetMonths: 2 });
    expect(salesSummary("2026-01", { "2025-12": 1000, "2026-01": 1200 }, {})).toMatchObject({ prev: 1000, change: 20, pct: null, ytd: 1200, ytdPct: null });
  });
  it("counts follow-ups opened, closed and overdue as of the month end", () => {
    const row = (opened: string, due: string, closed: string | null) => ({ doctor: "د", clinic: "", note: "", opened, due, closed });
    const f = followupCounts([
      row("2026-11-03", "2026-11-10", "2026-11-12"), // opened + closed in month
      row("2026-10-20", "2026-11-05", null),         // opened before, still open, overdue
      row("2026-11-25", "2026-12-05", null),         // opened, not yet due
      row("2026-11-02", "2026-11-20", "2026-12-02"), // closed only after month end → overdue at month end
      row("2026-12-01", "2026-12-02", null),         // after the month: ignored
    ], "2026-11-01", "2026-11-30", "2026-12-01");
    expect(f.counts).toEqual({ opened: 3, closed: 1, overdue: 2 });
    expect(f.overdue.map(x => x.due)).toEqual(["2026-11-05", "2026-11-20"]);
  });
});

describe("monthly notifications", () => {
  it("links each rep to his own report for last month and the admins to the team view, keyed on the 1st", () => {
    const n = monthlyNotifications("2027-01-01", [{ id: REP }], [{ id: "adm" }]);
    expect(n).toHaveLength(2);
    expect(n[0]).toMatchObject({ user_id: REP, day: "2027-01-01", url: "/reports/monthly?month=2026-12" });
    expect(n[0].message).toContain("ديسمبر 2026");
    expect(n[1]).toMatchObject({ user_id: "adm", day: "2027-01-01", url: "/admin/reports?view=reps&from=2026-12-01&to=2026-12-31" });
    expect(n[0].url).not.toContain("rep=");
  });
});
