import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));

import { doctorUpdateSchema } from "@/lib/validation";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

describe("admin doctor edit schema", () => {
  it("keeps e-mail, uppercases the class and rejects unknown classes and states", () => {
    expect(doctorUpdateSchema.parse({ email: "dr@clinic.sa", classification: "b" })).toMatchObject({ email: "dr@clinic.sa", classification: "B" });
    expect(doctorUpdateSchema.safeParse({ classification: "Z" }).success).toBe(false);
    expect(doctorUpdateSchema.safeParse({ status: "deleted" }).success).toBe(false);
    expect(doctorUpdateSchema.safeParse({ email: "not-an-email" }).success).toBe(false);
  });
});

// Against a disposable test database only (tests/helpers/test-db.ts decides; never a shared or production one).
const LOCAL = TEST_DB.ok;
describe.skipIf(!LOCAL)(`PATCH /api/admin/doctors/[id] (test database)${dbSkipNote}`, async () => {
  const { query } = await import("@/lib/db");
  const { PATCH } = await import("@/app/api/admin/doctors/[id]/route");
  let doctorId = "", adminId = "";
  const patch = (id: string, body: unknown) => PATCH(new Request("http://localhost", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

  beforeAll(async () => {
    adminId = (await query<{ id: string }>("SELECT id FROM users WHERE role='admin' AND active ORDER BY created_at LIMIT 1")).rows[0].id;
    mocks.session.mockResolvedValue({ id: adminId, role: "admin", name: "Owner" });
    doctorId = (await query<{ id: string }>("INSERT INTO doctors(name, clinic_name, city, phone, email, status) VALUES('Dr Edit Test','Edit Clinic','Riyadh','0500000999','','active') RETURNING id")).rows[0].id;
  });
  afterAll(async () => {
    await query("DELETE FROM audit_logs WHERE entity='doctor' AND entity_id=$1", [doctorId]);
    await query("DELETE FROM doctors WHERE id=$1", [doctorId]);
  });

  it("saves the e-mail and class and writes one audit row with the old and new values", async () => {
    const r = await patch(doctorId, { email: "edit@clinic.sa", classification: "a", phone: "0500000999" });
    expect(r.status).toBe(200);
    expect((await r.json()).changed.sort()).toEqual(["classification", "email"]);
    const d = (await query("SELECT email, classification FROM doctors WHERE id=$1", [doctorId])).rows[0];
    expect(d).toEqual({ email: "edit@clinic.sa", classification: "A" });
    const a = (await query("SELECT actor_id, details FROM audit_logs WHERE entity='doctor' AND entity_id=$1", [doctorId])).rows;
    expect(a).toHaveLength(1);
    expect(a[0].actor_id).toBe(adminId);
    const details = JSON.parse(a[0].details);
    expect(details.email).toEqual({ from: "", to: "edit@clinic.sa" });
    expect(details.classification.to).toBe("A");
  });
  it("rejects a bad id, a bad class and a rep", async () => {
    expect((await patch("not-a-uuid", { name: "X Y" })).status).toBe(400);
    expect((await patch(doctorId, { classification: "Z" })).status).toBe(400);
    mocks.session.mockResolvedValueOnce({ id: adminId, role: "sales_rep", name: "Rep" });
    expect((await patch(doctorId, { name: "Dr Changed" })).status).toBe(403);
    expect((await patch("00000000-0000-4000-8000-000000000000", { name: "Dr Nobody" })).status).toBe(404);
  });
});
