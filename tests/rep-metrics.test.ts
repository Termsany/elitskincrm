import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { countedPlan, DONE, isDone, itemDone, monthDays, monthFrac, visitDay } from "@/lib/rep-metrics";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

describe("rep-metrics definitions", () => {
  it("a done visit is completed or follow-up, on its Riyadh day", () => {
    expect(DONE).toBe("('completed','follow_up')");
    expect(isDone("dv")).toBe("dv.status::text IN ('completed','follow_up')");
    expect(visitDay()).toBe("(v.visited_at AT TIME ZONE 'Asia/Riyadh')::date");
  });
  it("a planned visit counts once its plan was sent (never a draft or a rejected plan), and is done by its linked visit or a free done visit to that doctor in the item's Sun–Sat week", () => {
    expect(countedPlan()).toBe("p.status::text NOT IN ('rejected','draft')");
    const sql = itemDone();
    expect(sql).toContain("il.plan_item_id=pi.id");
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
// Against a disposable test database only (tests/helpers/test-db.ts decides; never a shared or production one).
const LOCAL = TEST_DB.ok;
describe.skipIf(!LOCAL)(`plan % agrees everywhere (test database)${dbSkipNote}`, async () => {
  const { pool, query } = await import("@/lib/db");
  const { planAdherence } = await import("@/lib/rep-metrics");
  const { todayBoard } = await import("@/lib/visit-intel");
  const { teamWeek } = await import("@/lib/plan-week");
  const { repBoard } = await import("@/lib/rep-board");
  const { hubReps } = await import("@/lib/report-hub");
  const { rawScores } = await import("@/lib/rep-score");
  const { monthlyReport } = await import("@/lib/monthly-report");
  const { coverageRows, frequencies, monthFrac: frac, visitCounts } = await import("@/lib/rep-metrics");
  const { coverageSummary } = await import("@/lib/plan-week-core");
  const { adminDashboard } = await import("@/lib/admin-dashboard");
  const { getReportRows } = await import("@/lib/report-extra");
  const { hubDoctors } = await import("@/lib/doctors-hub");
  const { priority } = await import("@/lib/doctor-priority");
  const { dueFollowupDoctorsSql } = await import("@/lib/followups-sql");
  const { riyadhToday } = await import("@/lib/riyadh-day");
  let rep = "", plans: string[] = [], visits: string[] = [], fuDocs: string[] = [];
  beforeAll(async () => {
    rep = (await query<{ id: string }>("SELECT id FROM users WHERE role='sales_rep' AND active ORDER BY email LIMIT 1")).rows[0].id;
    const [d1, d2, d3, d4, d5] = (await query<{ id: string }>("SELECT id FROM doctors WHERE status='active' ORDER BY name LIMIT 5")).rows.map(r => r.id);
    fuDocs = [d4, d5];
    // week 2031-06-01 (Sun) … 06-07: Mon d1, Tue d2, Wed d3; d1 seen on Wed (same week, other day), d2 follow-up on Tue, d3 cancelled
    const p = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-06-01','2031-06-07','approved') RETURNING id", [rep])).rows[0].id;
    const x = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-06-08','2031-06-14','rejected') RETURNING id", [rep])).rows[0].id;
    plans = [p, x];
    await query("INSERT INTO plan_items(plan_id, doctor_id, planned_date, priority, sort_order) VALUES($1,$2,'2031-06-02','medium',0),($1,$3,'2031-06-03','medium',1),($1,$4,'2031-06-04','medium',2),($5,$2,'2031-06-09','medium',0)", [p, d1, d2, d3, x]);
    visits = (await query<{ id: string }>(`INSERT INTO visits(doctor_id, sales_rep_id, visited_at, status, notes) VALUES
      ($1,$4,'2031-06-04 09:00+03','completed','fixture visit'),($2,$4,'2031-06-03 10:00+03','follow_up','fixture visit'),($3,$4,'2031-06-04 11:00+03','cancelled','fixture visit'),
      ($3,$4,'2031-06-05 11:00+03','postponed','fixture visit') RETURNING id`, [d1, d2, d3, rep])).rows.map(r => r.id);
    // follow-ups around the real today: d4 open and due two days ago; d5 due yesterday but closed by a later done visit
    visits.push(...(await query<{ id: string }>(`INSERT INTO visits(doctor_id, sales_rep_id, visited_at, status, notes, follow_up_at) VALUES
      ($1,$3,now() - interval '5 days','follow_up','fixture visit',(now() AT TIME ZONE 'Asia/Riyadh')::date - 2),
      ($2,$3,now() - interval '6 days','follow_up','fixture visit',(now() AT TIME ZONE 'Asia/Riyadh')::date - 1),
      ($2,$3,now() - interval '3 days','completed','fixture visit',NULL) RETURNING id`, [d4, d5, rep])).rows.map(r => r.id));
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
  it("a postponed visit is recorded but never counted as done", async () => {
    const vc = (await visitCounts([rep], "2031-06-01", "2031-06-07"))[0];
    expect(vc).toMatchObject({ total: 4, done: 2, cancelled: 1 });
    const days = await getReportRows("daily", { from: "2031-06-01", to: "2031-06-07", repId: rep, city: "" });
    const sum = (k: string) => days.reduce((s, r) => s + Number(r[k]), 0);
    expect([sum("visits"), sum("completed")]).toEqual([vc.total, vc.done]);
  });
  it("home coverage counts doctors: active doctors per class, and those with a done visit this month", async () => {
    const reps = (await query<{ id: string }>("SELECT id FROM users WHERE role='sales_rep' AND active")).rows.map(r => r.id);
    const s = coverageSummary(await coverageRows(reps, "2031-06", "2031-06-05"), await frequencies(), frac("2031-06-05"));
    const mine = s.reps.get(rep)!;
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2031-06-05T12:00:00+03:00"));
    const home = (await adminDashboard("Owner")).pulse.coverage;
    vi.useRealTimers();
    for (const cls of ["A", "B", "C"]) {
      const want = (await query<{ total: number; visited: number }>(`SELECT count(*)::int total, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM visits v WHERE v.doctor_id=d.id
          AND v.status::text IN ('completed','follow_up') AND v.visited_at >= '2031-06-01'::date))::int visited
        FROM doctors d WHERE COALESCE(d.status,'active')='active' AND upper(btrim(d.classification))=$1`, [cls])).rows[0];
      expect(home.find(c => c.cls === cls) ?? { total: 0, visited: 0 }).toMatchObject(want);
      // a doctor is counted once however many reps visit him
      expect(want.visited).toBeLessThanOrEqual(want.total);
    }
    // d1 (completed) and d2 (follow-up) count, the cancelled and the postponed visits to d3 do not
    expect(mine.done).toBe(2);
  });
  it("the bell, the rep home and the doctors list «متابعات» tag count the same follow-ups", async () => {
    const today = riyadhToday();
    const bell = (await query<{ n: number }>(dueFollowupDoctorsSql("$1", "$2::date"), [rep, today])).rows[0].n;
    const list = (await hubDoctors({ id: rep, role: "sales_rep" }, 30, null)).filter(d => priority(d, null, today).tags.includes("followup")).map(d => d.id);
    expect(bell).toBe(list.length);
    expect(list).toContain(fuDocs[0]);
    expect(list).not.toContain(fuDocs[1]);
  });
});
