import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));

import { normalizePlanItems } from "@/lib/plan-changes";
import { doctorUpdateFields } from "@/lib/doctor-request-apply";
import { ADMIN_PLAN_EDIT_ERROR, canEditPlanItems } from "@/lib/agenda";
import { POST as addItem } from "@/app/api/agenda/plan-items/route";
import { PATCH as reviewAgendaRequest } from "@/app/api/agenda/requests/[id]/route";

const D = "00000000-0000-4000-8000-0000000000d1";

describe("plan item validation", () => {
  it("rejects empty, oversized, malformed and out-of-period visits", () => {
    expect(normalizePlanItems([], "2026-12-06", "2026-12-10")).toEqual({ error: expect.stringContaining("زيارة واحدة") });
    expect(normalizePlanItems(Array(51).fill({ doctor_id: D, planned_date: "2026-12-06" }), "2026-12-06", "2026-12-10")).toEqual({ error: "الحد 50 زيارة" });
    expect(normalizePlanItems([{ doctor_id: "x", planned_date: "2026-12-06" }], "2026-12-06", "2026-12-10")).toEqual({ error: "بيانات زيارة غير صحيحة" });
    expect(normalizePlanItems([{ doctor_id: D, planned_date: "2026-12-11" }], "2026-12-06", "2026-12-10")).toEqual({ error: expect.stringContaining("داخل فترة الخطة") });
    expect(normalizePlanItems("nope", "2026-12-06", "2026-12-10")).toHaveProperty("error");
  });
  it("normalises priority, product and note", () => {
    const r = normalizePlanItems([{ doctor_id: D, planned_date: "2026-12-07", priority: "weird", product_id: "bad", note: "x".repeat(400) }], "2026-12-06", "2026-12-10");
    expect("items" in r && r.items[0]).toMatchObject({ doctor_id: D, planned_date: "2026-12-07", priority: "medium", product_id: null });
    expect("items" in r && r.items[0].note?.length).toBe(300);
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

describe("admin cannot change a rep's plan from the agenda", () => {
  beforeEach(() => mocks.session.mockReset());
  it("only the plan owner edits its items", () => {
    expect(canEditPlanItems({ id: "a", role: "admin" }, "rep")).toBe(false);
    expect(canEditPlanItems({ id: "rep", role: "sales_rep" }, "rep")).toBe(true);
    expect(canEditPlanItems({ id: "rep2", role: "sales_rep" }, "rep")).toBe(false);
  });
  it("POST /api/agenda/plan-items answers 403 for the admin before touching the database", async () => {
    mocks.session.mockResolvedValue({ id: "a", role: "admin", name: "المدير" });
    const r = await addItem(new Request("http://x/api/agenda/plan-items", { method: "POST", body: JSON.stringify({ date: "2030-01-06", doctorId: D, repId: D }) }));
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe(ADMIN_PLAN_EDIT_ERROR);
  });
  it("change-request review accepts only approved/rejected", async () => {
    mocks.session.mockResolvedValue({ id: "a", role: "admin", name: "المدير" });
    const r = await reviewAgendaRequest(new Request("http://x", { method: "PATCH", body: JSON.stringify({ status: "maybe" }) }), { params: Promise.resolve({ id: D }) });
    expect(r.status).toBe(400);
  });
});

// Against the local test database only (never a shared one): concurrent creation must leave one plan.
const LOCAL = !!process.env.DATABASE_URL?.includes("/crm2?host=/var/run/postgresql");
describe.skipIf(!LOCAL)("plan creation is atomic (local database)", async () => {
  const { pool, query } = await import("@/lib/db");
  const created: string[] = [];
  afterAll(async () => { if (created.length) await query("DELETE FROM plans WHERE id = ANY($1::uuid[])", [created]); await pool.end(); });

  it("a double tap creates one pending plan and refuses the second", async () => {
    const rep = (await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE role='sales_rep' AND active LIMIT 1")).rows[0];
    const doc = (await query<{ id: string }>("SELECT id FROM doctors WHERE status='active' LIMIT 1")).rows[0];
    if (!rep || !doc) return;
    mocks.session.mockResolvedValue({ id: rep.id, role: "sales_rep", name: rep.name });
    const { POST } = await import("@/app/api/plans/route");
    const body = JSON.stringify({ period: "weekly", period_start: "2031-01-05", period_end: "2031-01-09", items: [{ doctor_id: doc.id, planned_date: "2031-01-06" }] });
    const send = () => POST(new Request("http://x/api/plans", { method: "POST", body }));
    const [a, b] = await Promise.all([send(), send()]);
    const statuses = [a.status, b.status].sort();
    for (const r of [a, b]) if (r.status === 201) created.push((await r.json()).id);
    expect(statuses).toEqual([201, 409]);
    const n = await query("SELECT count(*)::int n FROM plans WHERE user_id=$1 AND period_start='2031-01-05'", [rep.id]);
    expect(n.rows[0].n).toBe(1);
    const items = await query("SELECT count(*)::int n FROM plan_items WHERE plan_id=$1", [created[0]]);
    expect(items.rows[0].n).toBe(1);
  });

  it("re-submitting a draft does not notify twice, and an empty draft cannot be sent", async () => {
    const rep = (await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE role='sales_rep' AND active LIMIT 1")).rows[0];
    if (!rep) return;
    mocks.session.mockResolvedValue({ id: rep.id, role: "sales_rep", name: rep.name });
    const { PATCH } = await import("@/app/api/plans/[id]/route");
    const p = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-02-02','2031-02-06','draft') RETURNING id", [rep.id])).rows[0].id;
    created.push(p);
    const submit = () => PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify({ submit: true }) }), { params: Promise.resolve({ id: p }) });
    expect((await submit()).status).toBe(400);
    const doc = (await query<{ id: string }>("SELECT id FROM doctors WHERE status='active' LIMIT 1")).rows[0];
    await query("INSERT INTO plan_items(plan_id, doctor_id, planned_date, priority, sort_order) VALUES($1,$2,'2031-02-03','medium',0)", [p, doc.id]);
    const before = (await query("SELECT count(*)::int n FROM task_notifications WHERE plan_id=$1", [p])).rows[0].n;
    expect((await submit()).status).toBe(200);
    const mid = (await query("SELECT count(*)::int n FROM task_notifications WHERE plan_id=$1", [p])).rows[0].n;
    expect((await submit()).status).toBe(409);
    const after = (await query("SELECT count(*)::int n FROM task_notifications WHERE plan_id=$1", [p])).rows[0].n;
    expect(mid).toBeGreaterThan(before);
    expect(after).toBe(mid);
  });
  it("the rep's agenda flow still works and two quick adds open a single daily plan", async () => {
    const rep = (await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE role='sales_rep' AND active LIMIT 1")).rows[0];
    const docs = (await query<{ id: string }>("SELECT id FROM doctors WHERE status='active' LIMIT 2")).rows;
    if (!rep || docs.length < 2) return;
    const { addPlanItem, movePlanItem, removePlanItem } = await import("@/lib/agenda");
    const u = { id: rep.id, role: "sales_rep", name: rep.name };
    const [a, b] = await Promise.all([addPlanItem(u, rep.id, "2031-03-04", docs[0].id, null, ""), addPlanItem(u, rep.id, "2031-03-04", docs[1].id, null, "")]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const plans = (await query<{ id: string; status: string }>("SELECT id, status::text status FROM plans WHERE user_id=$1 AND period_start='2031-03-04'", [rep.id])).rows;
    created.push(...plans.map(p => p.id));
    expect(plans).toHaveLength(1);
    expect(plans[0].status).toBe("pending");
    const items = (await query<{ id: string }>("SELECT id FROM plan_items WHERE plan_id=$1 ORDER BY sort_order", [plans[0].id])).rows;
    expect(items).toHaveLength(2);
    expect((await movePlanItem(u, items[0].id, "2031-03-05", "")).status).toBe(400); // outside the daily plan
    expect((await removePlanItem(u, items[0].id, "العيادة مغلقة")).status).toBe(200);
    const admin = { id: "00000000-0000-4000-8000-0000000000aa", role: "admin", name: "المدير" };
    expect(await removePlanItem(admin, items[1].id, "")).toEqual({ status: 403, error: ADMIN_PLAN_EDIT_ERROR });
    expect(await movePlanItem(admin, items[1].id, "2031-03-04", "")).toEqual({ status: 403, error: ADMIN_PLAN_EDIT_ERROR });
    expect(await addPlanItem(admin, rep.id, "2031-03-04", docs[0].id, null, "")).toEqual({ status: 403, error: ADMIN_PLAN_EDIT_ERROR });
  });
  it("on an approved plan the rep's moves fold into one pending change request", async () => {
    const rep = (await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE role='sales_rep' AND active LIMIT 1")).rows[0];
    const docs = (await query<{ id: string }>("SELECT id FROM doctors WHERE status='active' LIMIT 2")).rows;
    if (!rep || docs.length < 2) return;
    const { movePlanItem } = await import("@/lib/agenda");
    const u = { id: rep.id, role: "sales_rep", name: rep.name };
    const p = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-04-06','2031-04-10','approved') RETURNING id", [rep.id])).rows[0].id;
    created.push(p);
    const ids: string[] = [];
    for (const [i, d] of docs.entries()) ids.push((await query<{ id: string }>("INSERT INTO plan_items(plan_id, doctor_id, planned_date, priority, sort_order) VALUES($1,$2,'2031-04-06','medium',$3) RETURNING id", [p, d.id, i])).rows[0].id);
    const r = await Promise.all(ids.map(id => movePlanItem(u, id, "2031-04-07", "")));
    expect(r.map(x => x.status)).toEqual([202, 202]);
    const reqs = (await query<{ proposed_items: unknown[] }>("SELECT proposed_items FROM plan_edit_requests WHERE plan_id=$1 AND status='pending'", [p])).rows;
    expect(reqs).toHaveLength(1);
    expect(reqs[0].proposed_items).toHaveLength(2);
    expect((await query("SELECT count(*)::int n FROM plan_items WHERE plan_id=$1 AND planned_date='2031-04-06'", [p])).rows[0].n).toBe(2);
  });
});
