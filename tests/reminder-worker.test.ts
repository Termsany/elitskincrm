import { describe, expect, it, vi } from "vitest";
import { CLEANUP_STATEMENTS, dueDailyJobs, isReminderHour, runDailyCleanup, sendTaskReminders } from "../scripts/plan-reminder-worker.mjs";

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

  it("calls the protected task reminder endpoint with the configured bearer secret", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ created: 3 }), { status: 200 }));
    const created = await sendTaskReminders({ secret: "unit-test-secret", baseUrl: "http://app:3100", fetchImpl });
    expect(created).toBe(3);
    expect(fetchImpl).toHaveBeenCalledWith(new URL("/api/tasks/reminders", "http://app:3100"), expect.objectContaining({
      method: "GET",
      headers: { authorization: "Bearer unit-test-secret" },
      cache: "no-store",
    }));
  });

  it("does not make unauthenticated requests", async () => {
    const fetchImpl = vi.fn();
    await expect(sendTaskReminders({ secret: "", fetchImpl })).rejects.toThrow("CRON_SECRET is not configured");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
