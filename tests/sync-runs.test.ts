import { describe, expect, it } from "vitest";
import { snapshotOf } from "@/lib/sync-runs";
import { runStatus } from "@/lib/daftra";

/** «أرقام دفترة حتى …»: the figures are dated by the last run that finished, and a run that left documents behind is not a clean success. */
const NOW = new Date("2026-12-24T12:00:00Z");
const run = (status: "running" | "ok" | "partial" | "failed" | "cut", finished: string | null) => ({ status, finished_at: finished });

describe("the date of the Daftra figures", () => {
  it("is the last run that finished, even when a later run failed, and says so", () => {
    const s = snapshotOf([run("failed", "2026-12-24T11:00:00Z"), run("ok", "2026-12-24T10:00:00Z")], null, NOW);
    expect(s).toEqual({ at: "2026-12-24T10:00:00Z", partial: false, failedSince: true, stale: false });
  });
  it("a partial run dates the figures and is flagged; a running or cut-off run does not date them", () => {
    expect(snapshotOf([run("running", null), run("partial", "2026-12-24T11:30:00Z")], null, NOW)).toEqual({ at: "2026-12-24T11:30:00Z", partial: true, failedSince: false, stale: false });
    expect(snapshotOf([run("cut", null), run("ok", "2026-12-24T09:00:00Z")], null, NOW).at).toBe("2026-12-24T09:00:00Z");
  });
  it("figures older than 6 hours are stale; with no run at all the old single-row date is used, else nothing", () => {
    expect(snapshotOf([run("ok", "2026-12-24T05:59:00Z")], null, NOW).stale).toBe(true);
    expect(snapshotOf([], "2026-12-24T11:00:00Z", NOW)).toEqual({ at: "2026-12-24T11:00:00Z", partial: false, failedSince: false, stale: false });
    expect(snapshotOf([], null, NOW)).toEqual({ at: null, partial: false, failedSince: false, stale: true });
    expect(snapshotOf([run("failed", "2026-12-24T11:00:00Z")], null, NOW)).toEqual({ at: null, partial: false, failedSince: true, stale: true });
  });
});

describe("a run that left documents behind", () => {
  it("is partial, not ok: a failed invoice, a failed return document or a skipped clean-up", () => {
    expect(runStatus({ failed: 0, returnsFailed: 0, pruneSkipped: null })).toBe("ok");
    expect(runStatus({ failed: 2, returnsFailed: 0, pruneSkipped: null })).toBe("partial");
    expect(runStatus({ failed: 0, returnsFailed: 1, pruneSkipped: null })).toBe("partial");
    expect(runStatus({ failed: 0, pruneSkipped: { listed: 10, stored: 900 } })).toBe("partial");
  });
});
