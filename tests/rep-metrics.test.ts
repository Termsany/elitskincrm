import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { countedPlan, DONE, isDone, itemDone, monthDays, monthFrac, visitDay } from "@/lib/rep-metrics";

describe("rep-metrics definitions", () => {
  it("a done visit is completed or follow-up, on its Riyadh day", () => {
    expect(DONE).toBe("('completed','follow_up')");
    expect(isDone("dv")).toBe("dv.status::text IN ('completed','follow_up')");
    expect(visitDay()).toBe("(v.visited_at AT TIME ZONE 'Asia/Riyadh')::date");
  });
  it("a planned visit counts unless its plan was rejected, and is done by a done visit to that doctor in the item's Sun–Sat week", () => {
    expect(countedPlan()).toBe("p.status::text <> 'rejected'");
    const sql = itemDone();
    expect(sql).toContain("dv.doctor_id=pi.doctor_id AND dv.sales_rep_id=p.user_id");
    expect(sql).toContain("pi.planned_date - extract(dow FROM pi.planned_date)::int + 6");
  });
  it("month length and the share of the month behind us", () => {
    expect(monthDays("2028-02")).toBe(29);
    expect(monthFrac("2026-06-15")).toBe(0.5);
    expect(monthFrac("2026-07-01", "2026-06")).toBe(1);
    expect(monthFrac("2026-05-31", "2026-06")).toBe(0);
  });
});

// One fixture, four screens: the admin home, team plans, the reps list/report hub and the score must agree. Local database only.
const LOCAL = !!process.env.DATABASE_URL?.includes("/crm2?host=/var/run/postgresql");
describe.skipIf(!LOCAL)("plan % agrees everywhere (local database)", async () => {
  const { pool, query } = await import("@/lib/db");
  const { planAdherence } = await import("@/lib/rep-metrics");
  const { todayBoard } = await import("@/lib/visit-intel");
  const { teamWeek } = await import("@/lib/plan-week");
  const { repBoard } = await import("@/lib/rep-board");
  const { hubReps } = await import("@/lib/report-hub");
  const { rawScores } = await import("@/lib/rep-score");
  const { monthlyReport } = await import("@/lib/monthly-report");
  let rep = "", plans: string[] = [], visits: string[] = [];
  beforeAll(async () => {
    rep = (await query<{ id: string }>("SELECT id FROM users WHERE role='sales_rep' AND active ORDER BY email LIMIT 1")).rows[0].id;
    const [d1, d2, d3] = (await query<{ id: string }>("SELECT id FROM doctors WHERE status='active' ORDER BY name LIMIT 3")).rows.map(r => r.id);
    // week 2031-06-01 (Sun) … 06-07: Mon d1, Tue d2, Wed d3; d1 seen on Wed (same week, other day), d2 follow-up on Tue, d3 cancelled
    const p = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-06-01','2031-06-07','approved') RETURNING id", [rep])).rows[0].id;
    const x = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-06-08','2031-06-14','rejected') RETURNING id", [rep])).rows[0].id;
    plans = [p, x];
    await query("INSERT INTO plan_items(plan_id, doctor_id, planned_date, priority, sort_order) VALUES($1,$2,'2031-06-02','medium',0),($1,$3,'2031-06-03','medium',1),($1,$4,'2031-06-04','medium',2),($5,$2,'2031-06-09','medium',0)", [p, d1, d2, d3, x]);
    visits = (await query<{ id: string }>(`INSERT INTO visits(doctor_id, sales_rep_id, visited_at, status, notes) VALUES
      ($1,$4,'2031-06-04 09:00+03','completed','fixture visit'),($2,$4,'2031-06-03 10:00+03','follow_up','fixture visit'),($3,$4,'2031-06-04 11:00+03','cancelled','fixture visit') RETURNING id`, [d1, d2, d3, rep])).rows.map(r => r.id);
  });
  afterAll(async () => {
    vi.useRealTimers();
    if (visits.length) await query("DELETE FROM visits WHERE id = ANY($1::uuid[])", [visits]);
    if (plans.length) await query("DELETE FROM plans WHERE id = ANY($1::uuid[])", [plans]);
    await pool.end();
  });

  it("the week: 3 planned, 2 done on team plans, the reps list and the metric itself", async () => {
    expect((await planAdherence("2031-06-01", "2031-06-07", [rep]))[0]).toMatchObject({ planned: 3, done: 2 });
    const team = (await teamWeek("2031-06-01", "2031-06-03")).board.find(b => b.id === rep)!;
    expect([team.planned, team.done]).toEqual([3, 2]);
    const row = (await repBoard("2031-06-03", { manager: false, repId: rep })).rows[0];
    expect(row.week).toMatchObject({ planned: 3, done: 2, pct: 67 });
    expect(row.today).toMatchObject({ planned: 1, done: 1 });
  });
  it("today on the admin home matches the reps list", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2031-06-03T12:00:00+03:00"));
    const home = (await todayBoard()).board.find(b => b.rep_id === rep)!;
    vi.useRealTimers();
    expect([home.planned, home.done]).toEqual([1, 1]);
  });
  it("the month score counts the same items and leaves the rejected plan out", async () => {
    const raw = (await rawScores("2031-06", "2031-06-15", rep))[0].raw;
    expect([raw.planned, raw.planDone]).toEqual([3, 2]);
    const hub = (await hubReps({ from: "2031-06-01", to: "2031-06-15", repId: rep, city: "" }, "2031-06-15", false)).rows[0];
    expect(hub.plan).toBe(67);
  });
  it("the sales manager gets no expenses, returns or pay in the rows or the monthly report", async () => {
    const mgr = (await hubReps({ from: "2031-06-01", to: "2031-06-15", repId: rep, city: "" }, "2031-06-15", true)).rows[0];
    for (const k of ["expenses", "returns", "salary"]) expect(mgr).not.toHaveProperty(k);
    const owner = (await repBoard("2031-06-15", { manager: false, repId: rep })).rows[0];
    expect(owner).toHaveProperty("expenses");
    const rpt = await monthlyReport(rep, "2031-06", "2031-06-15", { expenses: false });
    expect(rpt?.expenses).toBeNull();
    expect(JSON.stringify(rpt)).not.toMatch(/"salary"/);
  });
});
