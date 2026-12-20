import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));

import { doctorUpdateFields } from "@/lib/doctor-request-apply";
import { ADMIN_PLAN_EDIT_ERROR, canEditPlanItems, planRange, requestDates } from "@/lib/agenda";
import { CLOSED_DAY_ERROR, requestWhat } from "@/lib/plan-changes";
import { POST as addItem } from "@/app/api/agenda/plan-items/route";
import { DELETE as removeItem, PATCH as moveItem } from "@/app/api/agenda/plan-items/[id]/route";
import { PATCH as reviewAgendaRequest } from "@/app/api/agenda/requests/[id]/route";
import { DELETE as closeDay, POST as openDay } from "@/app/api/plans/days/route";
import { POST as autoPlan } from "@/app/api/plans/auto/route";
import { PATCH as decidePlan } from "@/app/api/plans/[id]/route";
import { POST as saveFreq } from "@/app/api/plans/frequencies/route";
import { GET as coverage } from "@/app/api/plans/coverage/route";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

const D = "00000000-0000-4000-8000-0000000000d1";
const ADMIN = { id: "a", role: "admin", name: "المدير" };
const req = (body: unknown, method = "POST") => new Request("http://x", { method, body: JSON.stringify(body) });
const params = () => ({ params: Promise.resolve({ id: D }) });

describe("plan helpers", () => {
  it("a weekly plan's visits may sit on any day of its Sunday–Saturday week", () => {
    expect(planRange("weekly", "2026-12-06", "2026-12-10")).toEqual({ from: "2026-12-06", to: "2026-12-12" });
    expect(planRange("daily", "2026-12-07", "2026-12-07")).toEqual({ from: "2026-12-07", to: "2026-12-07" });
  });
  it("a change request is re-checked on the days it targets", () => {
    expect(requestDates([{ op: "move", to: "2026-12-08" }, { op: "add", to: "2026-12-07" }, { op: "remove", date: "2026-12-06" }, { op: "replace", items: [{ planned_date: "2026-12-09" }] }]))
      .toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
  });
  it("describes a change request in one line", () => {
    expect(requestWhat([{ op: "move", doctor_name: "د. سارة", from: "2026-12-07", to: "2026-12-08" }, { op: "remove", doctor_name: "د. علي", date: "2026-12-09" }]))
      .toBe("نقل د. سارة من 2026-12-07 إلى 2026-12-08، حذف د. علي (2026-12-09)");
  });
});

describe("doctor update request", () => {
  it("applies only non-empty fields that differ from the doctor now", () => {
    const cur = { name: "د. أحمد", clinic_name: "عيادة النخبة", city: "الرياض", specialty: "جلدية", classification: "A", phone: "0500", email: "" };
    expect(doctorUpdateFields(cur, { ...cur, phone: "0555", email: "" })).toEqual({ phone: "0555" });
    expect(doctorUpdateFields(cur, { name: "د. أحمد", clinic_name: "", city: "", specialty: "", classification: "", phone: "", email: "a@b.co" })).toEqual({ email: "a@b.co" });
    expect(doctorUpdateFields(cur, cur)).toEqual({});
  });
});

describe("the admin reviews plans and never edits them (route level, before the database)", () => {
  beforeEach(() => { mocks.session.mockReset(); mocks.session.mockResolvedValue(ADMIN); });
  it("only the plan owner edits its items", () => {
    expect(canEditPlanItems({ id: "a", role: "admin" }, "rep")).toBe(false);
    expect(canEditPlanItems({ id: "rep", role: "sales_rep" }, "rep")).toBe(true);
    expect(canEditPlanItems({ id: "rep2", role: "sales_rep" }, "rep")).toBe(false);
  });
  it("adding, moving and removing a planned visit answer 403", async () => {
    for (const r of [await addItem(req({ date: "2030-01-06", doctorId: D })), await moveItem(req({ date: "2030-01-07" }, "PATCH"), params()), await removeItem(req({ reason: "x" }, "DELETE"), params())]) {
      expect(r.status).toBe(403);
      expect((await r.json()).error).toBe(ADMIN_PLAN_EDIT_ERROR);
    }
  });
  it("opening a Friday, filling a week from the due list and editing a plan's visits answer 403", async () => {
    expect((await openDay(req({ date: "2030-01-04" }))).status).toBe(403);
    expect((await closeDay(req({ date: "2030-01-04" }, "DELETE"))).status).toBe(403);
    expect((await autoPlan(req({}))).status).toBe(403);
    expect((await decidePlan(req({ items: [] }, "PATCH"), params())).status).toBe(403);
  });
  it("rejecting a plan or sending it back needs a note", async () => {
    for (const status of ["rejected", "needs_revision"]) expect((await decidePlan(req({ status, admin_note: "" }, "PATCH"), params())).status).toBe(400);
  });
  it("change-request review accepts only approved/rejected", async () => {
    expect((await reviewAgendaRequest(req({ status: "maybe" }, "PATCH"), params())).status).toBe(400);
  });
  it("visit requirements per class are validated", async () => {
    expect((await saveFreq(req({ frequencies: [{ classification: "D", visits_per_month: 2 }] }))).status).toBe(400);
    expect((await saveFreq(req({ frequencies: [{ classification: "A", visits_per_month: 99 }] }))).status).toBe(400);
  });
  it("a rep cannot read team coverage or change requirements", async () => {
    mocks.session.mockResolvedValue({ id: "r", role: "sales_rep", name: "مندوب" });
    expect((await coverage(new Request("http://x/api/plans/coverage"))).status).toBe(403);
    expect((await saveFreq(req({ frequencies: [{ classification: "A", visits_per_month: 4 }] }))).status).toBe(403);
  });
  it("only Friday or Saturday can be opened", async () => {
    mocks.session.mockResolvedValue({ id: "r", role: "sales_rep", name: "مندوب" });
    expect((await openDay(req({ date: "2030-01-06" }))).status).toBe(400); // a Sunday
    expect((await openDay(req({ date: "2020-01-03" }))).status).toBe(400); // a Friday that passed
  });
});

// Against a disposable test database only (tests/helpers/test-db.ts decides; never a shared or production one).
const LOCAL = TEST_DB.ok;
describe.skipIf(!LOCAL)(`weekly plans (test database)${dbSkipNote}`, async () => {
  const { pool, query } = await import("@/lib/db");
  const { addPlanItem, movePlanItem, removePlanItem, reviewChangeRequest } = await import("@/lib/agenda");
  const created: string[] = [];
  let repId = "";
  const rep = async () => {
    const r = (await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE role='sales_rep' AND active ORDER BY email LIMIT 1")).rows[0];
    repId = r.id; mocks.session.mockResolvedValue({ id: r.id, role: "sales_rep", name: r.name });
    return { id: r.id, role: "sales_rep", name: r.name };
  };
  const docs = async (n: number) => (await query<{ id: string }>("SELECT id FROM doctors WHERE status='active' ORDER BY name LIMIT $1", [n])).rows.map(d => d.id);
  const planOf = async (day: string) => (await query<{ id: string; status: string; ps: string; pe: string; period: string }>("SELECT id, status::text status, period::text period, period_start::text ps, period_end::text pe FROM plans WHERE user_id=$1 AND period_start<=$2::date AND period_end>=$2::date", [repId, day])).rows;
  afterAll(async () => {
    if (created.length) await query("DELETE FROM plans WHERE id = ANY($1::uuid[])", [created]);
    if (repId) await query("DELETE FROM plan_open_days WHERE user_id=$1 AND day >= '2031-01-01'", [repId]);
    await pool.end();
  });

  it("two quick adds on a day with no plan open one weekly draft (Sunday–Saturday), and a repeat is refused", async () => {
    const u = await rep(); const [d1, d2] = await docs(2);
    const [a, b] = await Promise.all([addPlanItem(u, u.id, "2031-03-04", d1, null, ""), addPlanItem(u, u.id, "2031-03-04", d2, null, "")]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const plans = await planOf("2031-03-04"); created.push(...plans.map(p => p.id));
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ status: "draft", period: "weekly", ps: "2031-03-02", pe: "2031-03-08" });
    expect((await addPlanItem(u, u.id, "2031-03-04", d1, null, "")).status).toBe(409);
    const items = (await query<{ id: string }>("SELECT id FROM plan_items WHERE plan_id=$1 ORDER BY sort_order", [plans[0].id])).rows;
    expect((await movePlanItem(u, items[0].id, "2031-03-09", "")).status).toBe(400); // next week
    expect((await removePlanItem(u, items[0].id, "العيادة مغلقة")).status).toBe(200);
    expect(await removePlanItem(ADMIN, items[1].id, "")).toEqual({ status: 403, error: ADMIN_PLAN_EDIT_ERROR });
  });

  it("Friday is closed until the rep opens it; then it takes visits, and it closes again only when empty", async () => {
    const u = await rep(); const [d1, d2] = await docs(2);
    const fri = "2031-03-07", sat = "2031-03-08";
    expect(await addPlanItem(u, u.id, fri, d1, null, "")).toEqual({ status: 400, error: CLOSED_DAY_ERROR });
    expect((await openDay(req({ date: fri }))).status).toBe(200);
    const a = await addPlanItem(u, u.id, fri, d1, null, "");
    expect(a.status).toBe(201);
    created.push(...(await planOf(fri)).map(p => p.id));
    const item = (await query<{ id: string }>("SELECT pi.id FROM plan_items pi JOIN plans p ON p.id=pi.plan_id WHERE p.user_id=$1 AND pi.planned_date=$2", [u.id, fri])).rows[0];
    expect((await movePlanItem(u, item.id, sat, "")).status).toBe(400); // Saturday still closed
    expect((await closeDay(req({ date: fri }, "DELETE"))).status).toBe(409);
    expect((await removePlanItem(u, item.id, "")).status).toBe(200);
    expect((await closeDay(req({ date: fri }, "DELETE"))).status).toBe(200);
    expect(await addPlanItem(u, u.id, fri, d2, null, "")).toEqual({ status: 400, error: CLOSED_DAY_ERROR });
  });

  it("a draft goes out once; editing it while pending keeps it pending and tells the admin once", async () => {
    const u = await rep(); const [d1, d2, d3] = await docs(3);
    const p = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-02-02','2031-02-08','draft') RETURNING id", [u.id])).rows[0].id;
    created.push(p);
    const submit = () => decidePlan(req({ submit: true }, "PATCH"), { params: Promise.resolve({ id: p }) });
    expect((await submit()).status).toBe(400); // empty
    await query("INSERT INTO plan_items(plan_id, doctor_id, planned_date, priority, sort_order) VALUES($1,$2,'2031-02-03','medium',0)", [p, d1]);
    expect((await submit()).status).toBe(200);
    expect((await submit()).status).toBe(409);
    expect((await addPlanItem(u, u.id, "2031-02-04", d2, null, "")).status).toBe(201);
    expect((await addPlanItem(u, u.id, "2031-02-05", d3, null, "")).status).toBe(201);
    expect((await planOf("2031-02-04"))[0].status).toBe("pending");
    const n = await query("SELECT count(DISTINCT user_id)::int users, count(*)::int n FROM task_notifications WHERE plan_id=$1 AND kind='plan_updated' AND is_read=false", [p]);
    expect(n.rows[0].n).toBe(n.rows[0].users);
  });

  it("on an approved plan moves fold into one change request, re-checked when approved", async () => {
    const u = await rep(); const [d1, d2] = await docs(2);
    const p = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-04-06','2031-04-12','approved') RETURNING id", [u.id])).rows[0].id;
    created.push(p);
    const ids: string[] = [];
    for (const [i, d] of [d1, d2].entries()) ids.push((await query<{ id: string }>("INSERT INTO plan_items(plan_id, doctor_id, planned_date, priority, sort_order) VALUES($1,$2,'2031-04-06','medium',$3) RETURNING id", [p, d, i])).rows[0].id);
    expect((await Promise.all(ids.map(id => movePlanItem(u, id, "2031-04-07", "")))).map(x => x.status)).toEqual([202, 202]);
    const reqs = (await query<{ id: string; proposed_items: unknown[] }>("SELECT id, proposed_items FROM plan_edit_requests WHERE plan_id=$1 AND status='pending'", [p])).rows;
    expect(reqs).toHaveLength(1);
    expect(reqs[0].proposed_items).toHaveLength(2);
    // a stale request onto a closed Friday is refused on approval
    const stale = (await query<{ id: string }>(`INSERT INTO plan_edit_requests(plan_id, requested_by, note, proposed_items, original_items, status) VALUES($1,$2,'',$3,'[]','pending') RETURNING id`,
      [p, u.id, JSON.stringify([{ op: "add", doctor_id: d1, doctor_name: "x", to: "2031-04-11" }])])).rows[0].id;
    expect((await reviewChangeRequest(ADMIN, stale, true, "")).status).toBe(409);
    await query("UPDATE plan_edit_requests SET status='cancelled' WHERE id=$1", [stale]);
    expect((await reviewChangeRequest({ ...ADMIN, id: u.id }, reqs[0].id, true, "")).status).toBe(200);
    expect((await query("SELECT count(*)::int n FROM plan_items WHERE plan_id=$1 AND planned_date='2031-04-07'", [p])).rows[0].n).toBe(2);
  });
});
