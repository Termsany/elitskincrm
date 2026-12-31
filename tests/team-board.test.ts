import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { repStatus, tickOrder, worstFirst } from "@/lib/team-board-core";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

/** «متابعة الفريق»: one state per rep from his plan and his sales, and the doctors that need a move. */
describe("a rep's state is the worse of his commitment and his sales", () => {
  const base = { done: 9, due: 10, sales: 90, salesDue: 100, dayOfMonth: 20 };
  it("both at 80% or more is «منتظم»", () => {
    expect(repStatus(base)).toMatchObject({ status: "ok", commitPct: 90, salesPct: 90, because: null, busyButWeak: false });
    expect(repStatus({ ...base, done: 8, sales: 80 }).status).toBe("ok");
  });
  it("weak sales pull a committed rep down to «متابعة», and say why", () => {
    expect(repStatus({ ...base, sales: 55 })).toMatchObject({ status: "follow", because: "sales", busyButWeak: true });
  });
  it("commitment under 50% is «يحتاج تدخل» whatever the sales", () => {
    expect(repStatus({ ...base, done: 3, due: 9 })).toMatchObject({ status: "act", because: "commit", commitPct: 33 });
    expect(repStatus({ ...base, done: 3, due: 9, sales: 20 })).toMatchObject({ status: "act", because: "both" });
  });
  it("sales alone never say «يحتاج تدخل» before the 15th", () => {
    expect(repStatus({ ...base, sales: 10, dayOfMonth: 14 }).status).toBe("follow");
    expect(repStatus({ ...base, sales: 10, dayOfMonth: 15 }).status).toBe("act");
  });
  it("a side with nothing to measure is left out: no item due, no target", () => {
    expect(repStatus({ done: 0, due: 0, sales: 10, salesDue: 100, dayOfMonth: 20 })).toMatchObject({ status: "act", commitPct: null, because: "sales" });
    expect(repStatus({ done: 4, due: 10, sales: 500, salesDue: null, dayOfMonth: 20 })).toMatchObject({ status: "act", salesPct: null, because: "commit" });
    expect(repStatus({ done: 0, due: 0, sales: null, salesDue: null, dayOfMonth: 20 })).toMatchObject({ status: "ok", measured: false });
  });
  it("orders the worst first and draws a week by day", () => {
    expect((["ok", "act", "follow"] as const).slice().sort(worstFirst)).toEqual(["act", "follow", "ok"]);
    expect(tickOrder([{ day: "2026-11-03", fate: "open" }, { day: "2026-11-02", fate: "missed" }, { day: "2026-11-02", fate: "on_day" }])).toEqual(["on_day", "missed", "open"]);
  });
});

describe.skipIf(!TEST_DB.ok)("the team board against PostgreSQL", () => {
  let c: Awaited<ReturnType<typeof openTx>>;
  const id: Record<string, string> = {};
  // Wednesday 2026-11-04 of the week 11-01 (Sun) … 11-07
  const TODAY = "2026-11-04", MON = "2026-11-02", TUE = "2026-11-03", THU = "2026-11-05";
  const visit = async (doctor: string, day: string, o: { status?: string; outcome?: string; follow?: string } = {}) =>
    (await c.query(`INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status, outcome, follow_up_at) VALUES($1,$2,($3::date + time '10:00') AT TIME ZONE 'Asia/Riyadh','ملاحظة كافية عن الزيارة والطبيب',$4::visit_status,$5,$6::date) RETURNING id`,
      [id[doctor], id.rep, day, o.status ?? "completed", o.outcome ?? null, o.follow ?? null])).rows[0].id as string;
  const item = (doctor: string, day: string) => c.query("INSERT INTO plan_items(plan_id, doctor_id, planned_date) VALUES($1,$2,$3)", [id.plan, id[doctor], day]);

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(`${TODAY}T13:00:00+03:00`));
    c = await openTx();
    id.rep = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Board Rep','board-rep@test.local','x','sales_rep') RETURNING id")).rows[0].id;
    for (const d of ["a", "b", "c", "d", "q", "lateA", "freshA"]) id[d] = (await c.query("INSERT INTO doctors(name, classification, city) VALUES($1,$2,'Khobar') RETURNING id", [`Board Doctor ${d}`, d.endsWith("A") ? "A" : "B"])).rows[0].id;
    id.plan = (await c.query("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2026-11-01','2026-11-07','approved') RETURNING id", [id.rep])).rows[0].id;
    await item("a", MON); await visit("a", MON);            // on the day
    await item("b", MON); await visit("b", TODAY);          // made up today
    await item("c", TUE); await visit("c", TUE, { status: "postponed" }); // unable
    await item("d", TODAY);                                 // due today, nothing yet: open
    await item("freshA", THU);                              // tomorrow: open
    await visit("q", TODAY, { outcome: "quote" });          // outside the plan
    await visit("q", "2026-10-20", { outcome: "quote", follow: "2026-10-25" }); // closed by the later visit to q
    await visit("lateA", "2026-10-01");                     // class A, 34 days ago, in no plan
    await visit("freshA", "2026-10-30");
  });
  afterAll(async () => { vi.useRealTimers(); await closeTx(); });

  it("gives the rep his week item by item, the visits outside it and his late class-A doctors", async () => {
    const { teamBoard } = await import("@/lib/team-board");
    const r = (await teamBoard(TODAY)).reps.find(x => x.rep_id === id.rep)!;
    expect(r).toMatchObject({ planned: 5, done: 2, due: 3, outside: 1, unable: 1, missed: 0, aLate: 1 });
    expect(r.ticks).toEqual(["on_day", "late", "unable", "open", "open"]);
    expect(r.startedAt).toBe("10:00");
  });
  it("opens his day: today's planned visit, the one made up today and the one outside the plan", async () => {
    const { repDayDetail } = await import("@/lib/team-board");
    const d = await repDayDetail(id.rep, TODAY);
    expect(d.rows.map(x => `${x.doctor} ${x.fate}`).sort()).toEqual(["Board Doctor d open", "Board Doctor q outside"]);
    expect(d.areas).toEqual(["Khobar"]);
  });
  it("lists the class-A doctor nobody visited, and leaves out the quote that was followed", async () => {
    const { actionDoctors } = await import("@/lib/team-board");
    const k = await actionDoctors(TODAY);
    const late = k.a.rows.find(x => x.id === id.lateA)!;
    expect(late).toMatchObject({ rep_id: id.rep, why: "لم يُزر منذ 34 يومًا" });
    expect(k.a.rows.some(x => x.id === id.freshA)).toBe(false);
    expect(k.out.rows.some(x => x.id === id.lateA)).toBe(true);
    expect(k.out.rows.some(x => x.id === id.freshA)).toBe(false);
    expect(k.quote.rows.some(x => x.id === id.q)).toBe(false);
  });
  it("lists a quote request once it has waited with no follow-up", async () => {
    const { actionDoctors } = await import("@/lib/team-board");
    await visit("b", "2026-10-28", { outcome: "quote" }); // 7 days ago; b was visited again today, so it is followed
    const waiting = (await c.query("INSERT INTO doctors(name, classification) VALUES('Board Doctor w','B') RETURNING id")).rows[0].id as string;
    await c.query(`INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status, outcome) VALUES($1,$2,('2026-10-29'::date + time '10:00') AT TIME ZONE 'Asia/Riyadh','ملاحظة كافية عن الزيارة والطبيب','completed','quote')`, [waiting, id.rep]);
    const k = await actionDoctors(TODAY);
    expect(k.quote.rows.find(x => x.id === waiting)).toMatchObject({ rep: "Board Rep", why: "طلب عرض سعر منذ 6 أيام بلا متابعة" });
    expect(k.quote.rows.some(x => x.id === id.b)).toBe(false);
  });
});
