import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

vi.mock("@/lib/session", () => ({ getCurrentUser: async () => ({ id: "00000000-0000-4000-8000-0000000000a1", role: "admin", name: "T Owner" }) }));
vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

// «تقرير العيادة» in the reports hub: the products query grouped by name while its samples sub-select read p.id,
// which PostgreSQL refuses at planning time — the card answered 500 for every clinic.
describe.skipIf(!TEST_DB.ok)(`GET /api/admin/reports/clinic${dbSkipNote}`, () => {
  let clinic = "";
  beforeAll(async () => {
    const c = await openTx();
    const one = async (sql: string, v: unknown[] = []) => (await c.query(sql, v)).rows[0].id as string;
    const rep = await one("INSERT INTO users(name,email,password_hash,role) VALUES('T Rep','t-clinic-report@test.local','x','sales_rep') RETURNING id");
    // the doctors_sync_clinic trigger finds or creates the clinic from the doctor's clinic name and city
    const doctor = await one("INSERT INTO doctors(name, clinic_name, city) VALUES('T report doctor','T report clinic','Riyadh') RETURNING id");
    clinic = (await c.query("SELECT clinic_id::text id FROM doctors WHERE id=$1", [doctor])).rows[0].id;
    const product = await one("INSERT INTO products(name) VALUES('T report product') RETURNING id");
    const visit = await one("INSERT INTO visits(doctor_id, sales_rep_id, notes, status, visited_at) VALUES($1,$2,'visit note for the clinic report','completed', now() - interval '2 days') RETURNING id", [doctor, rep]);
    await c.query("INSERT INTO visit_presented_products(visit_id, product_id, reaction) VALUES($1,$2,'interested')", [visit, product]);
    await c.query("INSERT INTO visit_items(visit_id, product_id, kind, quantity) VALUES($1,$2,'sample',3)", [visit, product]);
  });
  afterAll(closeTx);

  it("answers 200 with the clinic's doctors, presented products (with samples) and recent visits", async () => {
    const { GET } = await import("@/app/api/admin/reports/clinic/route");
    const res = await GET(new Request(`http://localhost/api/admin/reports/clinic?id=${clinic}`));
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.products).toEqual([{ product: "T report product", presented: 1, interested: 1, sampled: 3 }]);
    expect(j.doctors).toHaveLength(1);
    expect(j.recentVisits).toHaveLength(1);
  });
});
