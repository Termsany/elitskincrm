import { describe, expect, it, vi } from "vitest";
import { CLEANUP_STATEMENTS, SCHEDULED_JOBS, callCron, daftraSyncedRecently, dueDailyJobs, dueHourlySync, dueScheduledJobs, isReminderHour, jobRan, runDailyCleanup, runDetached } from "../scripts/plan-reminder-worker.mjs";

describe("reminder worker", () => {
  it("runs the daily task reminders from 08:00 Riyadh time onwards", () => {
    expect(isReminderHour(new Date("2026-10-25T05:00:00.000Z"))).toBe(true);
    expect(isReminderHour(new Date("2026-10-25T04:59:00.000Z"))).toBe(false);
    expect(isReminderHour(new Date("2026-10-25T10:30:00.000Z"))).toBe(true);
    expect(isReminderHour(new Date("2026-10-25T20:59:00.000Z"))).toBe(true);
    expect(isReminderHour(new Date("2026-10-25T21:00:00.000Z"))).toBe(false);
  });

  it("sends each daily job once per Riyadh day, even after a restart past 08:00", () => {
    const empty = { plans: "", tasks: "", cleanup: "" };
    // fresh start at 09:15 Riyadh: everything still due today
    expect(dueDailyJobs(empty, new Date("2026-10-25T06:15:00.000Z"))).toEqual({ date: "2026-10-25", plans: true, tasks: true, cleanup: true });
    // before 08:00 only the cleanup runs
    expect(dueDailyJobs(empty, new Date("2026-10-25T03:00:00.000Z"))).toEqual({ date: "2026-10-25", plans: false, tasks: false, cleanup: true });
    const done = { plans: "2026-10-25", tasks: "2026-10-25", cleanup: "2026-10-25" };
    expect(dueDailyJobs(done, new Date("2026-10-25T12:00:00.000Z"))).toEqual({ date: "2026-10-25", plans: false, tasks: false, cleanup: false });
    // next Riyadh day (00:30 on the 26th) — cleanup due, reminders wait for 08:00
    expect(dueDailyJobs(done, new Date("2026-10-25T21:30:00.000Z"))).toEqual({ date: "2026-10-26", plans: false, tasks: false, cleanup: true });
  });

  it("runs every cleanup statement and reports the removed rows", async () => {
    const db = { query: vi.fn().mockResolvedValue({ rowCount: 2 }) };
    const removed = await runDailyCleanup(db);
    expect(db.query).toHaveBeenCalledTimes(CLEANUP_STATEMENTS.length);
    expect(Object.values(removed)).toEqual(CLEANUP_STATEMENTS.map(() => 2));
    const sql = CLEANUP_STATEMENTS.map(([, statement]) => statement).join("\n");
    expect(sql).toContain("DELETE FROM sessions WHERE expires_at < now()");
    expect(sql).toContain("interval '90 days'");
    expect(sql).toContain("interval '180 days'");
  });

  it("runs the Daftra sync once per Riyadh hour, from minute 5", () => {
    // 10:04 Riyadh — not yet
    expect(dueHourlySync("", new Date("2026-10-25T07:04:00.000Z"))).toEqual({ key: "2026-10-25T10", due: false });
    expect(dueHourlySync("", new Date("2026-10-25T07:05:00.000Z"))).toEqual({ key: "2026-10-25T10", due: true });
    expect(dueHourlySync("2026-10-25T10", new Date("2026-10-25T07:59:00.000Z")).due).toBe(false);
    expect(dueHourlySync("2026-10-25T10", new Date("2026-10-25T08:06:00.000Z"))).toEqual({ key: "2026-10-25T11", due: true });
    // midnight rolls the date in Riyadh time
    expect(dueHourlySync("2026-10-25T23", new Date("2026-10-25T21:10:00.000Z"))).toEqual({ key: "2026-10-26T00", due: true });
  });

  it("skips the hourly sync after a restart when the last one finished less than 50 minutes ago", async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ recent: true }], rowCount: 1 }) };
    expect(await daftraSyncedRecently(db)).toBe(true);
    expect(db.query.mock.calls[0][0]).toContain("interval '50 minutes'");
    db.query.mockResolvedValueOnce({ rows: [{ recent: null }], rowCount: 1 });
    expect(await daftraSyncedRecently(db)).toBe(false);
  });

  // Riyadh is UTC+3: 2026-12-03 is a Thursday, 2026-12-01 a Tuesday
  const due = (last: Record<string, string>, iso: string) => dueScheduledJobs(last, new Date(iso)).map((j: { job: string; period: string }) => `${j.job}@${j.period}`);
  it("schedules the morning jobs from 07:55, 08:00 and 08:05 Riyadh, once a day, and not after noon", () => {
    expect(due({}, "2026-12-02T04:54:00.000Z")).toEqual([]); // 07:54
    expect(due({}, "2026-12-02T04:55:00.000Z")).toEqual(["smart_daily@2026-12-02"]);
    expect(due({}, "2026-12-02T05:00:00.000Z")).toEqual(["smart_daily@2026-12-02", "morning_summary@2026-12-02"]);
    expect(due({ smart_daily: "2026-12-02", morning_summary: "2026-12-02" }, "2026-12-02T05:05:00.000Z")).toEqual(["owner_alerts@2026-12-02"]);
    expect(due({ smart_daily: "2026-12-02", morning_summary: "2026-12-02", owner_alerts: "2026-12-02" }, "2026-12-02T06:00:00.000Z")).toEqual([]);
    expect(due({ system_watch: "2026-12-02" }, "2026-12-02T09:30:00.000Z")).toEqual([]); // 12:30: a missed morning is not sent in the afternoon
  });
  it("runs the system watch from 09:10 Riyadh, and still the same day after a late start", () => {
    expect(due({ smart_daily: "2026-12-02", morning_summary: "2026-12-02", owner_alerts: "2026-12-02" }, "2026-12-02T06:09:00.000Z")).toEqual([]);
    expect(due({ smart_daily: "2026-12-02", morning_summary: "2026-12-02", owner_alerts: "2026-12-02" }, "2026-12-02T06:10:00.000Z")).toEqual(["system_watch@2026-12-02"]);
    expect(due({}, "2026-12-02T18:00:00.000Z")).toEqual(["system_watch@2026-12-02"]);
  });
  it("drafts next week's plans on Thursday at noon and builds the weekly visits report on Thursday evening", () => {
    expect(due({ smart_daily: "2026-12-03", morning_summary: "2026-12-03", owner_alerts: "2026-12-03", competitor_research: "2026-12", system_watch: "2026-12-03" }, "2026-12-03T09:00:00.000Z")).toEqual(["auto_plans@2026-12-03"]);
    expect(due({ auto_plans: "2026-12-03", competitor_research: "2026-12", system_watch: "2026-12-03" }, "2026-12-03T15:00:00.000Z")).toEqual(["visit_weekly_report@2026-12-03"]);
    expect(due({ system_watch: "2026-12-02" }, "2026-12-02T15:00:00.000Z")).toEqual([]); // Wednesday evening
  });
  it("sends the monthly report notice on day 1 from 09:00 Riyadh, once per month", () => {
    const m = (last: Record<string, string>, iso: string) => due(last, iso).filter((x: string) => x.startsWith("monthly"));
    expect(m({}, "2026-12-01T05:59:00.000Z")).toEqual([]);
    expect(m({}, "2026-12-01T06:00:00.000Z")).toEqual(["monthly_report_notify@2026-12"]);
    expect(m({ monthly_report_notify: "2026-12" }, "2026-12-01T10:00:00.000Z")).toEqual([]);
    expect(m({}, "2026-12-02T06:00:00.000Z")).toEqual([]);
  });
  it("covers every scheduled endpoint the proxy lets through", () => {
    expect(SCHEDULED_JOBS.map((j: { path: string }) => j.path)).toEqual(expect.arrayContaining(["/api/admin/morning-summary", "/api/admin/smart-daily", "/api/plans/auto", "/api/admin/visits/weekly-report", "/api/reports/monthly/notify", "/api/admin/owner-alerts"]));
  });

  it("checks the job ledger for the month", async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }) };
    expect(await jobRan("monthly_report_notify", "2026-11", db)).toBe(false);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining("worker_job_runs"), ["monthly_report_notify", "2026-11"]);
  });

  it("calls cron endpoints with the bearer, without following redirects, and rejects non-2xx", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ skipped: "not_configured" }), { status: 200 }));
    expect(await callCron("/api/admin/daftra/sync", { secret: "s", baseUrl: "http://app:3100", fetchImpl })).toEqual({ skipped: "not_configured" });
    expect(fetchImpl).toHaveBeenCalledWith(new URL("/api/admin/daftra/sync", "http://app:3100"), expect.objectContaining({ headers: { authorization: "Bearer s" }, redirect: "manual" }));
    fetchImpl.mockResolvedValueOnce(new Response("", { status: 404 }));
    await expect(callCron("/api/reports/monthly/notify", { secret: "s", fetchImpl })).rejects.toThrow("HTTP 404");
    await expect(callCron("/x", { secret: " ", fetchImpl })).rejects.toThrow("CRON_SECRET is not configured");
  });

  it("runs a slow or failing job in the background and never twice at once", async () => {
    const inFlight = new Map();
    let release = () => {};
    const slow = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    expect(runDetached(inFlight, "daftra sync", slow)).toBe(true);
    expect(runDetached(inFlight, "daftra sync", slow)).toBe(false);
    await Promise.resolve();
    expect(slow).toHaveBeenCalledTimes(1);
    release(); await inFlight.get("daftra sync");
    expect(inFlight.has("daftra sync")).toBe(false);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(runDetached(inFlight, "push dispatch", async () => { throw new Error("boom"); })).toBe(true);
    await inFlight.get("push dispatch");
    expect(spy).toHaveBeenCalledWith("push dispatch failed", "boom");
    spy.mockRestore();
  });
});
