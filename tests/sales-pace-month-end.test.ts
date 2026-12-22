import { describe, expect, it, vi } from "vitest";
import * as rules from "@/lib/pace-rules";

/**
 * The sales pace at the edges of a month: after the last working day nothing is "needed per day" (there is no day
 * left), the shortfall is still shown, and the team is computed like a rep — on money summed before it is rounded.
 * The database is replaced by canned rows: only the arithmetic of lib/sales-pace is under test.
 */
type Rep = { id: string; name: string; target: number; sales: Record<string, number>; leave?: [string, string] };
const h = vi.hoisted(() => ({ reps: [] as Rep[], former: {} as Record<string, number> }));
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

vi.mock("@/lib/reps", () => ({ activeReps: async (id?: string | null) => h.reps.filter(r => !id || r.id === id).map(r => ({ id: r.id, name: r.name })) }));
vi.mock("@/lib/targets", async () => {
  const core = await vi.importActual<typeof import("@/lib/targets-core")>("@/lib/targets-core");
  return {
    ...core,
    monthTargets: async () => new Map(h.reps.map(r => [r.id, r.target])),
    productList: async () => [], yearPlans: async () => new Map(), ownersByMonth: async () => () => null,
    leaveDays: async (_ids: string[], from: string, to: string) => new Map(h.reps.filter(r => r.leave).map(r => [r.id, new Set(core.workDays(r.leave![0] > from ? r.leave![0] : from, r.leave![1] < to ? r.leave![1] : to))])),
  };
});
vi.mock("@/lib/db", () => ({
  pool: {},
  query: async (sql: string) => {
    if (sql.includes("NOT (u.active")) return { rows: Object.entries(h.former).map(([day, v]) => ({ day, v: String(v) })) };
    if (sql.includes("max(fs.invoice_date)")) return { rows: h.reps.filter(r => Object.keys(r.sales).length).map(r => ({ rep_id: r.id, last: Object.keys(r.sales).sort().at(-1)! })) };
    if (sql.includes("COALESCE(p.name, fs.item)")) return { rows: [] };
    if (sql.includes("fs.invoice_date::text AS day")) return { rows: h.reps.flatMap(r => Object.entries(r.sales).map(([day, v]) => ({ rep_id: r.id, day, v: String(v) }))) };
    if (sql.includes("FROM daftra_sales_v fs")) return { rows: h.reps.map(r => ({ rep_id: r.id, v: String(sum(r.sales)) })) };
    return { rows: [] };
  },
}));
const { salesPace } = await import("@/lib/sales-pace");
const { sendPaceNudge } = await import("@/lib/sales-pace-watch");
const notified = vi.hoisted(() => [] as Array<{ to: unknown; message: string }>);
vi.mock("@/lib/notifications/notify", () => ({ notify: async (n: { to: unknown; message: string }) => { notified.push(n); return { written: 1, created: 1 }; } }));

// October 2026: the 1st is a Thursday, so the 30th is a Friday and the 31st a Saturday — the month ends on the weekend.
// Its working days (Sun–Thu) are 21, the last one Thursday the 29th.
describe("month end on a weekend (October 2026)", () => {
  it("after the last working day no day is left: the daily need does not apply and the shortfall is shown", async () => {
    h.reps = [{ id: "a", name: "أ", target: 10000, sales: { "2026-10-12": 4000, "2026-10-28": 2000 } }]; h.former = {};
    for (const today of ["2026-10-30", "2026-10-31"]) {
      const p = await salesPace(today, null, { sources: false });
      expect(p).toMatchObject({ work_days: 21, days_passed: 21, days_left: 0 });
      expect(p.team).toMatchObject({ target: 10000, actual: 6000, required_per_day: 0, remaining: 4000, projected: 6000, gap: 4000, pct: 60 });
      expect(p.reps[0]).toMatchObject({ days_left: 0, required_per_day: 0, remaining: 4000, projected: 6000, pct: 60, status: "bad" });
    }
    // the day before, one working day is left and the whole shortfall is that day's need — for the rep and the team alike
    const thu = await salesPace("2026-10-28", null, { sources: false });
    expect(thu).toMatchObject({ days_passed: 20, days_left: 1 });
    expect(thu.team).toMatchObject({ required_per_day: 4000, remaining: 4000 });
    expect(thu.reps[0]).toMatchObject({ days_left: 1, required_per_day: 4000, remaining: 4000 });
  });

  it("the nudge after the last working day names what is missing instead of «× 0 يوم»", async () => {
    h.reps = [{ id: "a", name: "أ", target: 10000, sales: { "2026-10-12": 4000 } }]; h.former = {}; notified.length = 0;
    await sendPaceNudge("2026-10-31");
    const own = notified.find(n => n.to === "a")!;
    expect(own.message).toContain("المتبقي على الهدف");
    expect(own.message).not.toContain("× 0");
  });

  it("target equal to sales: nothing remains and nothing is needed, on any day", async () => {
    h.reps = [{ id: "a", name: "أ", target: 5000, sales: { "2026-10-05": 5000 } }]; h.former = {};
    for (const today of ["2026-10-15", "2026-10-29", "2026-10-31"]) {
      const p = await salesPace(today, null, { sources: false });
      expect(p.team).toMatchObject({ required_per_day: 0, remaining: 0 });
      expect(p.reps[0]).toMatchObject({ required_per_day: 0, remaining: 0 });
    }
  });

  it("a rep with no working days (on leave all month) has no pace, and the team keeps the calendar's days", async () => {
    h.reps = [
      { id: "a", name: "أ", target: 3000, sales: {}, leave: ["2026-10-01", "2026-10-31"] },
      { id: "b", name: "ب", target: 7000, sales: { "2026-10-06": 3500 } },
    ]; h.former = {};
    const p = await salesPace("2026-10-14", null, { sources: false });
    const a = p.reps.find(r => r.rep_id === "a")!, b = p.reps.find(r => r.rep_id === "b")!;
    expect(a).toMatchObject({ work_days: 0, days_passed: 0, days_left: 0, required_per_day: 0, remaining: 3000, projected: 0, pct: null, status: "none" });
    expect(b).toMatchObject({ work_days: 21, days_passed: 10, days_left: 11, remaining: 3500 });
    expect(p).toMatchObject({ work_days: 21, days_passed: 10, days_left: 11 });
    expect(p.team).toMatchObject({ target: 10000, actual: 3500, remaining: 6500, required_per_day: Math.round(6500 / 11) });
  });

  it("the team is summed before it is rounded, and a deactivated rep's sales are counted and shown apart", async () => {
    h.reps = [
      { id: "a", name: "أ", target: 1000.4, sales: { "2026-10-04": 100.4, "2026-10-05": 0.3 } },
      { id: "b", name: "ب", target: 1000.4, sales: { "2026-10-04": 100.4, "2026-10-05": 0.3 } },
      { id: "c", name: "ج", target: 1000.4, sales: { "2026-10-04": 100.4, "2026-10-05": 0.3 } },
    ]; h.former = { "2026-10-05": 0.3 };
    const p = await salesPace("2026-10-31", null, { sources: false });
    expect(p.reps.map(r => r.target)).toEqual([1000, 1000, 1000]);
    // 3 × 1000.4 = 3001.2 → 3001 (the rounded rows would add up to 3000); sales 3 × 100.7 + 0.3 = 302.4 → 302
    expect(p.team).toMatchObject({ target: 3001, actual: 302, remaining: 2699, former_actual: 0 });
    // the 5th: 3 × 0.3 + 0.3 = 1.2 → 1 (rounding each rep first gives 0)
    expect(p.team.daily[3]).toBe(301);
    expect(p.team.daily[4]).toBe(1);
  });
});

describe("paceFigures: one formula for the rep and the team", () => {
  const paceFigures = (rules as unknown as { paceFigures?: (t: number, a: number, w: number, p: number) => Record<string, number | null> }).paceFigures;
  it("exists and holds at the edges", () => {
    expect(paceFigures).toBeTypeOf("function");
    expect(paceFigures!(1000, 400, 20, 20)).toMatchObject({ days_left: 0, required_per_day: 0, remaining: 600, projected: 400, pct: 40 });
    expect(paceFigures!(1000, 400, 20, 10)).toMatchObject({ days_left: 10, required_per_day: 60, remaining: 600, projected: 800, expected_today: 500, pct: 80 });
    expect(paceFigures!(1000, 1200, 20, 10)).toMatchObject({ required_per_day: 0, remaining: 0, gap: 0 });
    expect(paceFigures!(1000, 0, 0, 0)).toMatchObject({ days_left: 0, required_per_day: 0, remaining: 1000, pct: null });
    expect(paceFigures!(0, 500, 20, 10)).toMatchObject({ pct: null, remaining: 0 });
  });
});
