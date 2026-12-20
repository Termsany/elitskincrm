import { afterAll, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/notifications/notify", () => ({ notify: vi.fn(async () => {}) }));
import { areaOf, buildAutoPlans } from "@/lib/auto-plan";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

// Against a disposable test database only (tests/helpers/test-db.ts decides; never a shared or production one).
const LOCAL = TEST_DB.ok;
describe.skipIf(!LOCAL)(`week plan drafts (test database)${dbSkipNote}`, async () => {
  const { query } = await import("@/lib/db");
  const weekStart = "2027-01-03", weekEnd = "2027-01-09"; // a Sunday well ahead, so no real plan is touched
  afterAll(async () => {
    const ids = (await query<{ id: string }>("SELECT id FROM plans WHERE period_start=$1::date AND status::text='draft'", [weekStart])).rows.map(r => r.id);
    await query("DELETE FROM plan_items WHERE plan_id = ANY($1::uuid[])", [ids]);
    await query("DELETE FROM plans WHERE id = ANY($1::uuid[])", [ids]);
  });
  it("puts each doctor in one rep's draft only, and each day in one area", async () => {
    const before = (await query<{ n: number }>("SELECT count(*)::int n FROM plans WHERE period_start=$1::date", [weekStart])).rows[0].n;
    expect(before).toBe(0);
    await buildAutoPlans("2026-12-31", { weekStart });
    const rows = (await query<{ doctor_id: string; rep: string; d: string; city: string }>(`SELECT pi.doctor_id::text, p.user_id::text rep, pi.planned_date::text d, COALESCE(dd.city,'') city
      FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN doctors dd ON dd.id=pi.doctor_id WHERE pi.planned_date BETWEEN $1::date AND $2::date`, [weekStart, weekEnd])).rows;
    expect(rows.length).toBeGreaterThan(0);
    const reps = new Map<string, Set<string>>();
    for (const r of rows) reps.set(r.doctor_id, (reps.get(r.doctor_id) || new Set()).add(r.rep));
    expect([...reps.values()].filter(s => s.size > 1)).toEqual([]);
    const days = new Map<string, Set<string>>();
    for (const r of rows) { const k = `${r.rep}|${r.d}`; days.set(k, (days.get(k) || new Set()).add(areaOf(r.city))); }
    expect([...days.values()].filter(s => s.size > 1)).toEqual([]);
  });
});
