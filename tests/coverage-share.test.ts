import { describe, expect, it, vi } from "vitest";
import { coverageSpans, coverageTotals } from "@/lib/coverage-share";

const FREQ = { A: 4, B: 2, C: 1 };
const row = (rep_id: string, doctor_id: string, cls: string | null, n: number) => ({ rep_id, doctor_id, city: "", cls, n });

describe("coverageTotals", () => {
  it("adds the reps up, caps a doctor at his required visits, and counts an unclassified doctor as C", () => {
    const t = coverageTotals([row("r1", "d1", "A", 6), row("r2", "d1", "A", 1), row("r1", "d2", "B", 1), row("r1", "d3", null, 0)], FREQ, "2026-12", "2026-12-25");
    expect(t).toMatchObject({ required: 11, done: 6, pct: 54.5 });
    expect(t.classes).toEqual([{ cls: "A", required: 8, done: 5, pct: 62.5 }, { cls: "B", required: 2, done: 1, pct: 50 }, { cls: "C", required: 1, done: 0, pct: 0 }]);
  });
  it("names no doctor or rep", () => {
    expect(JSON.stringify(coverageTotals([row("rep-secret", "doc-secret", "A", 1)], FREQ, "2026-12", "2026-12-25"))).not.toContain("secret");
  });
  it("gives no percentage when nothing is required", () => {
    expect(coverageTotals([], FREQ, "2026-12", "2026-12-25").pct).toBeNull();
  });
});

describe("coverageSpans", () => {
  it("sets this month against the same day of last month, over the turn of the year", () => {
    const s = coverageSpans("2027-01-10");
    expect(s.current).toEqual({ month: "2027-01", end: "2027-01-10" });
    expect(s.previous).toEqual({ month: "2026-12", end: "2026-12-10" });
    expect(s.closed.map(c => c.month)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
  });
  it("stops at the last day of a shorter month", () => {
    expect(coverageSpans("2027-03-31").previous.end).toBe("2027-02-28");
  });
});

/** The address itself, on a real database: closed without the key, and totals only with it. */
describe.skipIf(!process.env.DATABASE_URL)("GET /api/shared/coverage", () => {
  it("needs the shared key and answers with totals only", async () => {
    vi.stubEnv("SHARED_API_KEY", "test-shared-key");
    const { GET } = await import("@/app/api/shared/coverage/route");
    const call = (headers: Record<string, string>) => GET(new Request("http://localhost/api/shared/coverage", { headers }));
    expect((await call({})).status).toBe(403);
    const res = await call({ "x-api-key": "test-shared-key" }), j = await res.json();
    expect(res.status).toBe(200);
    expect(Object.keys(j).sort()).toEqual(["closed", "current", "previous"]);
    expect(Object.keys(j.current).sort()).toEqual(["classes", "done", "end", "month", "pct", "required"]);
    expect(j.current.classes.map((c: { cls: string }) => c.cls)).toEqual(["A", "B", "C"]);
    expect(j.closed).toHaveLength(6);
    vi.unstubAllEnvs();
  });
});
