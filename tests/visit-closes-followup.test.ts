import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));
vi.mock("@/lib/visit-insights", () => ({ analyzeVisit: vi.fn(async () => {}) }));

import { POST as postVisit } from "@/app/api/visits/route";
import { PATCH as patchFollowups } from "@/app/api/followups/route";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

const req = (method: string, body: unknown) => new Request("http://x", { method, body: JSON.stringify(body) });

describe("reopening follow-ups (route level, before the database)", () => {
  it("is the rep's only, and needs a list of ids", async () => {
    mocks.session.mockResolvedValue({ id: "o", role: "admin", name: "المالك" });
    expect((await patchFollowups(req("PATCH", { action: "reopen", ids: ["00000000-0000-4000-8000-000000000001"] }))).status).toBe(403);
    mocks.session.mockResolvedValue({ id: "r", role: "sales_rep", name: "مندوب" });
    expect((await patchFollowups(req("PATCH", { action: "reopen", ids: [] }))).status).toBe(400);
    expect((await patchFollowups(req("PATCH", { action: "delete", ids: ["00000000-0000-4000-8000-000000000001"] }))).status).toBe(400);
  });
});

// Against a disposable test database only (tests/helpers/test-db.ts decides; never a shared or production one).
const LOCAL = TEST_DB.ok;
describe.skipIf(!LOCAL)(`a visit closes the doctor's open follow-up, with «تراجع» (test database)${dbSkipNote}`, async () => {
  const { query } = await import("@/lib/db");
  let rep = "", doc = "", fu = "", other = "";
  beforeAll(async () => {
    const r = (await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE role='sales_rep' AND active ORDER BY created_at LIMIT 1")).rows[0];
    rep = r.id;
    doc = (await query<{ id: string }>("INSERT INTO doctors(name, clinic_name, city) VALUES($1,'Followup Close Clinic','Riyadh') RETURNING id", [`Dr. Followup Close ${Date.now() % 100000}`])).rows[0].id;
    const ins = () => query<{ id: string }>("INSERT INTO doctor_followups(doctor_id, sales_rep_id, title, due_at) VALUES($1,$2,'توصيل عينات',now()::date) RETURNING id", [doc, rep]);
    fu = (await ins()).rows[0].id; other = (await ins()).rows[0].id;
    mocks.session.mockResolvedValue({ id: rep, role: "sales_rep", name: r.name });
  });
  afterAll(async () => {
    await query("DELETE FROM doctor_followups WHERE doctor_id=$1", [doc]);
    await query("DELETE FROM visits WHERE doctor_id=$1", [doc]);
    await query("DELETE FROM doctors WHERE id=$1", [doc]);
  });
  const status = async (id: string) => (await query<{ status: string }>("SELECT status FROM doctor_followups WHERE id=$1", [id])).rows[0].status;
  const visit = (s: string, close: string[]) => postVisit(req("POST", { doctorId: doc, notes: "زيارة لاختبار إغلاق المتابعة", status: s, closeFollowups: close }));

  it("a visit that did not happen closes nothing", async () => {
    const r = await visit("postponed", [fu]);
    expect(r.status).toBe(201);
    expect((await r.json()).closed_followups).toEqual([]);
    expect(await status(fu)).toBe("open");
  });
  it("a done visit closes only the ticked follow-up, and «تراجع» reopens it", async () => {
    const r = await visit("completed", [fu]);
    expect(r.status).toBe(201);
    expect((await r.json()).closed_followups).toEqual([fu]);
    expect(await status(fu)).toBe("completed");
    expect(await status(other)).toBe("open");
    const u = await patchFollowups(req("PATCH", { action: "reopen", ids: [fu] }));
    expect(await u.json()).toEqual({ reopened: 1 });
    expect(await status(fu)).toBe("open");
  });
  it("another rep can neither close nor reopen it", async () => {
    const someone = (await query<{ id: string }>("SELECT id FROM users WHERE role='sales_rep' AND active AND id<>$1 LIMIT 1", [rep])).rows[0];
    if (!someone) return;
    await query("UPDATE doctor_followups SET status='completed', completed_at=now() WHERE id=$1", [other]);
    mocks.session.mockResolvedValue({ id: someone.id, role: "sales_rep", name: "آخر" });
    expect(await (await patchFollowups(req("PATCH", { action: "reopen", ids: [other] }))).json()).toEqual({ reopened: 0 });
    expect(await status(other)).toBe("completed");
  });
});
