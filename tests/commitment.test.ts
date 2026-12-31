import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { commitment, weeksAround, type CItem, type CVisit } from "@/lib/commitment-core";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

/** «الالتزام بالخطة»: every planned visit gets one answer, and a draft plan is never a commitment. */
// week 2026-11-01 (Sun) … 11-07
const SUN = "2026-11-01", MON = "2026-11-02", TUE = "2026-11-03", WED = "2026-11-04", THU = "2026-11-05", SAT = "2026-11-07";
const item = (id: string, doctor: string, day: string, link?: string | null): CItem => ({ id, rep_id: "r", doctor_id: doctor, day, linked: link !== undefined, link_day: link ?? null });
const visit = (id: string, doctor: string, day: string, o: Partial<CVisit> = {}): CVisit => ({ id, rep_id: "r", doctor_id: doctor, day, at: `${day} 10:00`, done: true, free: true, planned: false, ...o });

describe("what became of a planned visit", () => {
  it("on the day, early, made up later, unable, missed and not yet due", () => {
    const out = commitment([
      item("i1", "a", MON, MON), item("i2", "b", WED), item("i3", "c", MON), item("i4", "d", MON), item("i5", "e", MON), item("i6", "f", THU),
    ], [
      visit("v1", "a", MON, { free: false, planned: true }), visit("v2", "b", TUE), visit("v3", "c", WED),
      visit("v4", "d", MON, { done: false, free: false }),
    ], WED, SUN, SAT);
    expect(Object.fromEntries(out.items.map(i => [i.id, i.fate]))).toEqual({ i1: "on_day", i2: "early", i3: "late", i4: "unable", i5: "missed", i6: "open" });
    expect(out.reps[0]).toMatchObject({ planned: 6, done: 3, due: 5, on_day: 1, early: 1, late: 1, unable: 1, missed: 1, open: 1, outside: 0, daily: 20, weekly: 50 });
  });
  it("one visit answers one item: two items for a doctor in a week need two visits, and a third visit is outside the plan", () => {
    const two = [item("i1", "a", MON), item("i2", "a", WED)];
    expect(commitment(two, [visit("v1", "a", TUE)], SAT, SUN, SAT).items.map(i => i.fate)).toEqual(["late", "missed"]);
    const out = commitment(two, [visit("v1", "a", MON), visit("v2", "a", WED), visit("v3", "a", THU)], SAT, SUN, SAT);
    expect(out.items.map(i => i.fate)).toEqual(["on_day", "on_day"]);
    expect(out.outside.map(v => v.id)).toEqual(["v3"]);
  });
  it("a visit with no item, one unlinked by a person, and one linked to a draft plan's item are outside the plan", () => {
    const out = commitment([item("i1", "a", MON)], [visit("v1", "z", MON), visit("v2", "a", MON, { free: false }), visit("v3", "b", TUE, { free: false, planned: false })], SAT, SUN, SAT);
    expect(out.items[0].fate).toBe("missed");
    expect(out.reps[0]).toMatchObject({ planned: 1, done: 0, outside: 3 });
  });
  it("an item linked to a visit that is no longer done is not done, and a free visit does not answer it", () => {
    expect(commitment([item("i1", "a", MON, null)], [visit("v1", "a", TUE)], SAT, SUN, SAT).items[0].fate).toBe("missed");
  });
  it("a day range inside a week still sees the rest of that week", () => {
    expect(weeksAround(TUE, WED)).toEqual({ start: SUN, end: SAT });
    const out = commitment([item("i1", "a", TUE), item("i2", "b", THU)], [visit("v1", "a", THU), visit("v2", "c", MON)], SAT, TUE, WED);
    expect(out.items.map(i => [i.id, i.fate])).toEqual([["i1", "late"]]);
    expect(out.outside).toEqual([]);
  });
  it("a rep with only visits outside the plan has no percentages", () => {
    expect(commitment([], [visit("v1", "a", MON)], SAT, SUN, SAT).reps[0]).toMatchObject({ planned: 0, outside: 1, daily: null, weekly: null });
  });
});

describe.skipIf(!TEST_DB.ok)("commitment against PostgreSQL", () => {
  let c: Awaited<ReturnType<typeof openTx>>;
  const id: Record<string, string> = {};
  const visit = async (doctor: string, day: string, status = "completed") =>
    (await c.query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status) VALUES($1,$2,($3::date + time '10:00') AT TIME ZONE 'Asia/Riyadh','ملاحظة كافية عن الزيارة والطبيب',$4::visit_status) RETURNING id", [id[doctor], id.rep, day, status])).rows[0].id as string;
  const item = async (plan: string, doctor: string, day: string) =>
    (await c.query("INSERT INTO plan_items(plan_id, doctor_id, planned_date) VALUES($1,$2,$3) RETURNING id", [id[plan], id[doctor], day])).rows[0].id as string;
  const plan = async (status: string, start: string, end: string) =>
    (await c.query("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly',$2,$3,$4::plan_status) RETURNING id", [id.rep, start, end, status])).rows[0].id as string;

  beforeAll(async () => {
    c = await openTx();
    id.rep = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Commit Rep','commit-rep@test.local','x','sales_rep') RETURNING id")).rows[0].id;
    for (const d of ["a", "b", "c", "d", "e"]) id[d] = (await c.query("INSERT INTO doctors(name) VALUES($1) RETURNING id", [`Commit Doctor ${d}`])).rows[0].id;
    id.sent = await plan("approved", SUN, SAT);
    id.draft = await plan("draft", "2026-11-08", "2026-11-14");
    // sent plan: a on Monday (linked the same day), b on Monday (seen Wednesday), c on Tuesday (postponed), d on Tuesday (nothing)
    const ia = await item("sent", "a", MON), va = await visit("a", MON);
    await c.query("INSERT INTO plan_item_visits(plan_item_id, visit_id, source) VALUES($1,$2,'auto')", [ia, va]);
    await item("sent", "b", MON); await visit("b", WED);
    await item("sent", "c", TUE); await visit("c", TUE, "postponed");
    await item("sent", "d", TUE);
    await visit("e", THU); // no item
    // draft plan the week after: one item, and the rep did visit that doctor
    await item("draft", "a", "2026-11-09"); await visit("a", "2026-11-09");
  });
  afterAll(async () => { await closeTx(); });

  it("names every item of the sent plan and agrees with the plan % the screens already show", async () => {
    const { commitmentFor } = await import("@/lib/commitment");
    const { planAdherence } = await import("@/lib/rep-metrics");
    const out = await commitmentFor(SUN, SAT, { repIds: [id.rep], today: "2026-11-20", detail: true });
    expect(out.reps[0]).toMatchObject({ planned: 4, done: 2, on_day: 1, late: 1, unable: 1, missed: 1, open: 0, outside: 1, daily: 25, weekly: 50 });
    expect(out.items!.map(i => `${i.doctor} ${i.fate}`).sort()).toEqual(["Commit Doctor a on_day", "Commit Doctor b late", "Commit Doctor c unable", "Commit Doctor d missed"]);
    expect(out.outside!.map(v => v.doctor)).toEqual(["Commit Doctor e"]);
    const adh = (await planAdherence(SUN, SAT, [id.rep]))[0];
    expect([adh.planned, adh.done]).toEqual([out.reps[0].planned, out.reps[0].done]);
  });
  it("a draft plan is not a commitment: its items are not planned, and a visit to its doctor is outside the plan", async () => {
    const { commitmentFor } = await import("@/lib/commitment");
    const { planAdherence } = await import("@/lib/rep-metrics");
    expect(await planAdherence("2026-11-08", "2026-11-14", [id.rep])).toEqual([]);
    const draftWeek = (await commitmentFor("2026-11-08", "2026-11-14", { repIds: [id.rep], today: "2026-11-20" })).reps[0];
    expect(draftWeek).toMatchObject({ planned: 0, outside: 1 });
    // once the rep sends it, the same item counts
    await c.query("UPDATE plans SET status='pending' WHERE id=$1", [id.draft]);
    expect((await planAdherence("2026-11-08", "2026-11-14", [id.rep]))[0]).toMatchObject({ planned: 1, done: 1 });
    expect((await commitmentFor("2026-11-08", "2026-11-14", { repIds: [id.rep], today: "2026-11-20" })).reps[0]).toMatchObject({ planned: 1, on_day: 1, outside: 0 });
  });
});
