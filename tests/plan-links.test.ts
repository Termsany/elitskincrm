import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { matchStatus } from "@/lib/plan-links";

/**
 * «المطابقة»: a visit is linked to its plan item automatically only when there is no doubt; every other case is a
 * person's decision with a reason. Runs against PostgreSQL inside one transaction that is rolled back.
 */
vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

describe("the status of an unlinked visit", () => {
  it("no item is «خارج الخطة», one free item a suggestion, several items or a rival visit a conflict", () => {
    expect(matchStatus([])).toBe("unplanned");
    expect(matchStatus([{ same_day: false, rivals: 0 }])).toBe("suggest");
    expect(matchStatus([{ same_day: true, rivals: 1 }])).toBe("conflict");
    expect(matchStatus([{ same_day: true, rivals: 0 }, { same_day: false, rivals: 0 }])).toBe("conflict");
  });
});

describe.skipIf(!TEST_DB.ok)("plan item ↔ visit links (PostgreSQL)", () => {
  let c: Awaited<ReturnType<typeof openTx>>;
  const id: Record<string, string> = {};
  const admin = () => ({ id: id.admin, role: "admin" });
  // a Monday, a Wednesday of the same week and the Monday after, all in the past
  const MON = "2026-11-02", WED = "2026-11-04", NEXT = "2026-11-09", TODAY = "2026-12-01";
  const visit = async (doctor: string, day: string, status = "completed", notes = "ملاحظة كافية عن الزيارة والطبيب") =>
    (await c.query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status) VALUES($1,$2,($3::date + time '10:00') AT TIME ZONE 'Asia/Riyadh',$4,$5::visit_status) RETURNING id", [id[doctor], id.rep, day, notes, status])).rows[0].id as string;
  const item = async (doctor: string, day: string) =>
    (await c.query("INSERT INTO plan_items(plan_id, doctor_id, planned_date) VALUES($1,$2,$3) RETURNING id", [id.plan, id[doctor], day])).rows[0].id as string;
  const linkOf = async (visitId: string) => (await c.query("SELECT plan_item_id::text item, source FROM plan_item_visits WHERE visit_id=$1", [visitId])).rows[0] as { item: string; source: string } | undefined;

  beforeAll(async () => {
    c = await openTx();
    id.admin = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Link Admin','link-admin@test.local','x','admin') RETURNING id")).rows[0].id;
    id.rep = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Link Rep','link-rep@test.local','x','sales_rep') RETURNING id")).rows[0].id;
    id.other = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Link Other','link-other@test.local','x','sales_rep') RETURNING id")).rows[0].id;
    for (const d of ["a", "b", "c", "d", "e", "f"]) id[d] = (await c.query("INSERT INTO doctors(name) VALUES($1) RETURNING id", [`Link Doctor ${d}`])).rows[0].id;
    id.plan = (await c.query("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2026-11-01','2026-11-14','approved') RETURNING id", [id.rep])).rows[0].id;
  });
  afterAll(async () => { await closeTx(); });

  it("links a visit to the only item planned for that doctor on that day, once", async () => {
    const { autoLink } = await import("@/lib/plan-links");
    const i = await item("a", MON), v = await visit("a", MON);
    expect(await autoLink(c, v)).toBe(1);
    expect(await linkOf(v)).toEqual({ item: i, source: "auto" });
    expect(await autoLink(c, v)).toBe(0);
    expect(Number((await c.query("SELECT count(*) n FROM plan_item_visit_log WHERE visit_id=$1", [v])).rows[0].n)).toBe(1);
  });
  it("does not link a postponed visit, a visit on another day, or one of two visits that compete for the item", async () => {
    const { autoLink } = await import("@/lib/plan-links");
    await item("b", MON); const postponed = await visit("b", MON, "postponed");
    await item("c", MON); const late = await visit("c", WED);
    await item("d", MON); const one = await visit("d", MON), two = await visit("d", MON);
    await autoLink(c);
    for (const v of [postponed, late, one, two]) expect(await linkOf(v)).toBeUndefined();
  });
  it("the screen names each case, and keeps completeness apart from quality", async () => {
    const { reconciliation } = await import("@/lib/plan-links");
    await item("e", MON);                                   // never visited: missed
    await visit("f", MON, "completed", "تمت الزيارة.");               // no item, no result: unplanned
    const r = await reconciliation({ from: "2026-11-01", to: "2026-11-07", repId: id.rep }, TODAY);
    const by = (doctor: string) => r.rows.filter(x => x.doctor_id === id[doctor]).map(x => x.status).sort();
    expect(by("a")).toEqual(["linked"]);
    expect(by("b")).toEqual(["missed"]);                    // the postponed visit is not a done visit
    expect(by("c")).toEqual(["suggest"]);
    expect(by("d")).toEqual(["conflict", "conflict"]);
    expect(by("e")).toEqual(["missed"]);
    expect(by("f")).toEqual(["unplanned"]);
    expect(r.counts).toEqual({ linked: 1, suggest: 1, conflict: 2, unplanned: 1, missed: 2 });
    // 5 done visits, 4 with a result; quality is a separate 0..100 figure
    expect([r.visits, r.withResult, r.completeness]).toEqual([5, 4, 80]);
    expect(r.quality).toBeGreaterThan(0); expect(r.quality).toBeLessThanOrEqual(100);
    expect((await reconciliation({ from: "2026-11-01", to: "2026-11-07", repId: id.rep, status: "conflict" }, TODAY)).rows).toHaveLength(2);
  });
  it("a manual link needs a reason, the same rep and doctor, and both sides free", async () => {
    const { linkVisit, reconciliation } = await import("@/lib/plan-links");
    const r = await reconciliation({ from: "2026-11-01", to: "2026-11-07", repId: id.rep }, TODAY);
    const late = r.rows.find(x => x.doctor_id === id.c)!, linked = r.rows.find(x => x.doctor_id === id.a)!;
    const wrongDoctor = r.rows.find(x => x.doctor_id === id.e)!.item!.id;
    await expect(linkVisit(admin(), late.visit!.id, late.candidates[0].id, " ")).rejects.toThrow("سبب");
    await expect(linkVisit({ id: id.rep, role: "sales_rep" }, late.visit!.id, late.candidates[0].id, "تأخرت الزيارة يومين")).rejects.toMatchObject({ status: 403 });
    await expect(linkVisit(admin(), late.visit!.id, wrongDoctor, "تأخرت الزيارة يومين")).rejects.toThrow("نفسيهما");
    // a visit that already has its item cannot take a second one
    await expect(linkVisit(admin(), linked.visit!.id, await item("a", WED), "بند ثانٍ للطبيب نفسه")).rejects.toMatchObject({ status: 409 });
    await linkVisit(admin(), late.visit!.id, late.candidates[0].id, "تأخرت الزيارة يومين");
    expect(await linkOf(late.visit!.id)).toEqual({ item: late.candidates[0].id, source: "manual" });
    // the database itself refuses a second visit on the same item
    await c.query("SAVEPOINT s");
    await expect(c.query("INSERT INTO plan_item_visits(plan_item_id, visit_id, source) VALUES($1,$2,'manual')", [late.candidates[0].id, r.rows.find(x => x.doctor_id === id.f)!.visit!.id])).rejects.toThrow();
    await c.query("ROLLBACK TO SAVEPOINT s");
  });
  it("an unlink keeps its reason, and the visit is not linked again automatically", async () => {
    const { autoLink, unlinkVisit } = await import("@/lib/plan-links");
    const v = (await c.query("SELECT visit_id::text id FROM plan_item_visits WHERE source='auto' LIMIT 1")).rows[0].id as string;
    await expect(unlinkVisit(admin(), v, "")).rejects.toThrow("سبب");
    await unlinkVisit(admin(), v, "الزيارة كانت لطبيب آخر في العيادة");
    expect(await linkOf(v)).toBeUndefined();
    expect(await autoLink(c)).toBe(0);
    expect(await linkOf(v)).toBeUndefined();
    const log = (await c.query("SELECT action, source, reason, actor_id::text actor FROM plan_item_visit_log WHERE visit_id=$1 ORDER BY id", [v])).rows;
    expect(log.map(l => l.action)).toEqual(["link", "unlink"]);
    expect(log[1]).toMatchObject({ reason: "الزيارة كانت لطبيب آخر في العيادة", actor: id.admin });
    await expect(unlinkVisit(admin(), v, "مرة ثانية")).rejects.toMatchObject({ status: 404 });
  });
  it("an item of the week after is not a candidate, and an item planned for today or later is not missed", async () => {
    const { reconciliation } = await import("@/lib/plan-links");
    await item("f", NEXT);
    const r = await reconciliation({ from: "2026-11-01", to: "2026-11-14", repId: id.rep }, NEXT);
    expect(r.rows.find(x => x.doctor_id === id.f && x.visit)!.status).toBe("unplanned");
    expect(r.rows.some(x => x.doctor_id === id.f && x.status === "missed")).toBe(false);
  });
});

describe.skipIf(!TEST_DB.ok)("plan adherence reads the link (PostgreSQL)", () => {
  let c: Awaited<ReturnType<typeof openTx>>; const id: Record<string, string> = {};
  const SUN = "2026-10-04", MON = "2026-10-05", WED = "2026-10-07";
  const visit = async (doctor: string, day: string) => (await c.query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status) VALUES($1,$2,($3::date + time '10:00') AT TIME ZONE 'Asia/Riyadh','ملاحظة كافية عن الزيارة','completed') RETURNING id", [id[doctor], id.rep, day])).rows[0].id as string;
  const item = async (doctor: string, day: string) => (await c.query("INSERT INTO plan_items(plan_id, doctor_id, planned_date) VALUES($1,$2,$3) RETURNING id", [id.plan, id[doctor], day])).rows[0].id as string;
  const adherence = async () => { const { planAdherence } = await import("@/lib/rep-metrics"); return (await planAdherence(SUN, "2026-10-10", [id.rep]))[0]; };
  beforeAll(async () => {
    c = await openTx();
    id.admin = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Adh Admin','adh-admin@test.local','x','admin') RETURNING id")).rows[0].id;
    id.rep = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Adh Rep','adh-rep@test.local','x','sales_rep') RETURNING id")).rows[0].id;
    for (const d of ["a", "b"]) id[d] = (await c.query("INSERT INTO doctors(name) VALUES($1) RETURNING id", [`Adh Doctor ${d}`])).rows[0].id;
    id.plan = (await c.query("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2026-10-04','2026-10-10','approved') RETURNING id", [id.rep])).rows[0].id;
  });
  afterAll(async () => { await closeTx(); });

  it("two items of one doctor in a week need two visits: one visit no longer counts twice", async () => {
    await item("a", SUN); await item("a", WED); id.v1 = await visit("a", MON);
    expect(await adherence()).toMatchObject({ planned: 2, done: 1, done_before: 2 });
    id.v2 = await visit("a", WED);
    expect(await adherence()).toMatchObject({ planned: 2, done: 2 });
  });
  it("a visit on another day of the week still answers its one item, without anybody linking it", async () => {
    await item("b", SUN); id.vb = await visit("b", WED);
    expect(await adherence()).toMatchObject({ planned: 3, done: 3 });
  });
  it("a visit a person unlinked counts only when linked by hand again", async () => {
    const { autoLink, linkVisit, unlinkVisit } = await import("@/lib/plan-links");
    const admin = { id: id.admin, role: "admin" };
    const ib = (await c.query("SELECT id::text id FROM plan_items WHERE plan_id=$1 AND doctor_id=$2", [id.plan, id.b])).rows[0].id as string;
    await linkVisit(admin, id.vb, ib, "زيارة البند نفسه");
    expect(await adherence()).toMatchObject({ done: 3 });
    await unlinkVisit(admin, id.vb, "الزيارة كانت لغرض آخر");
    await autoLink(c);
    expect(await adherence()).toMatchObject({ planned: 3, done: 2, done_before: 3 });
    await linkVisit(admin, id.vb, ib, "تأكدت من المندوب");
    expect(await adherence()).toMatchObject({ done: 3 });
  });
});
