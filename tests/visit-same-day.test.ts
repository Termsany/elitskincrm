import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));
vi.mock("@/lib/visit-insights", () => ({ analyzeVisit: vi.fn(async () => {}) }));
import { sameRiyadhDay } from "@/lib/visit-same-day-rule";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

it("a day is a Riyadh day", () => {
  expect(sameRiyadhDay("2026-12-20T21:30:00Z", "2026-12-21T10:00:00Z")).toBe(true);
  expect(sameRiyadhDay("2026-12-20T20:30:00Z", "2026-12-20T21:30:00Z")).toBe(false);
});

describe.skipIf(!TEST_DB.ok)(`one visit per doctor per day${dbSkipNote}`, () => {
  let db: typeof import("@/lib/db"); const reps: string[] = []; const docs: string[] = [];
  const as = (i: number) => mocks.session.mockResolvedValue({ id: reps[i], role: "sales_rep", name: "مندوب", product_ids: [] });
  const post = async (doctor: number, status: string, extra: Record<string, unknown> = {}) => {
    const { POST } = await import("@/app/api/visits/route");
    const r = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ doctorId: docs[doctor], notes: "ملاحظة اختبار لزيارة اليوم الواحد", status, idempotencyKey: crypto.randomUUID(), ...extra }) }));
    return { status: r.status, body: await r.json() as { id?: string; code?: string; error?: unknown } };
  };
  const patch = async (id: string, body: unknown) => {
    const { PATCH } = await import("@/app/api/visits/[id]/route");
    return (await PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })).status;
  };
  beforeAll(async () => {
    db = await import("@/lib/db");
    for (const m of ["rep1@test.local", "rep2@test.local"]) reps.push((await db.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [m])).rows[0].id);
    for (let i = 0; i < 5; i++) docs.push((await db.query<{ id: string }>("INSERT INTO doctors(name) VALUES($1) RETURNING id", [`طبيب اليوم الواحد ${i}`])).rows[0].id);
  });
  afterAll(async () => {
    await db.query("DELETE FROM visits WHERE doctor_id = ANY($1::uuid[])", [docs]);
    await db.query("DELETE FROM doctors WHERE id = ANY($1::uuid[])", [docs]);
  });
  it("refuses the second visit; another rep, another day and a re-sent copy pass", async () => {
    as(0); const key = crypto.randomUUID();
    const first = await post(0, "completed", { idempotencyKey: key }); expect(first.status).toBeLessThan(300);
    expect(await post(0, "completed")).toMatchObject({ status: 409, body: { code: "same_day" } });
    expect(await post(0, "completed", { idempotencyKey: key })).toMatchObject({ status: 200, body: { id: first.body.id } });
    expect((await post(0, "completed", { visitedAt: new Date(Date.now() - 24 * 3600e3).toISOString() })).status).toBeLessThan(300);
    as(1); expect((await post(0, "completed")).status).toBeLessThan(300);
  });
  it("a cancelled entry never blocks, and cannot be turned into a second visit", async () => {
    as(0); const off = await post(1, "cancelled"); expect(off.status).toBeLessThan(300);
    expect((await post(1, "completed")).status).toBeLessThan(300);
    expect(await patch(off.body.id!, { status: "completed" })).toBe(409);
    expect(await patch(off.body.id!, { notes: "تعديل ملاحظة الزيارة الملغاة" })).toBe(200);
  });
  it("a postponed entry lets the real visit in, not a second postponed one", async () => {
    as(0); expect((await post(2, "postponed")).status).toBeLessThan(300);
    expect((await post(2, "postponed")).status).toBe(409);
    expect((await post(2, "completed")).status).toBeLessThan(300);
  });
  it("two requests at once record one visit", async () => {
    as(0); const r = await Promise.all([post(3, "completed"), post(3, "completed")]);
    expect(r.map(x => x.status < 300).sort()).toEqual([false, true]);
    const key = crypto.randomUUID(); const same = await Promise.all([post(4, "completed", { idempotencyKey: key }), post(4, "completed", { idempotencyKey: key })]);
    expect(same.every(x => x.status < 300) && same[0].body.id === same[1].body.id).toBe(true);
  });
  it("cancelled entries are not counted on the doctors hub", async () => {
    const { hubDoctors } = await import("@/lib/doctors-hub");
    const d = (await hubDoctors({ id: reps[0], role: "sales_rep" }, 30, null)).find(x => x.id === docs[1])!;
    expect([d.visits, d.total_visits]).toEqual([1, 1]);
  });
});
