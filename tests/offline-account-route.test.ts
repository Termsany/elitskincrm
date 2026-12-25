import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { randomUUID } from "node:crypto";

/**
 * Items 2 and 3, server side, against PostgreSQL (synthetic rows, removed afterwards): work sent from a shared device is never
 * recorded under another account, and a re-sent visit is recorded once with its samples.
 */
const state: { user: Record<string, unknown> | null } = { user: null };
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => state.user }));
vi.mock("@/lib/visit-insights", () => ({ analyzeVisit: async () => undefined }));
vi.mock("@/lib/notifications/notify", () => ({ notify: async () => undefined }));

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM visit_checkins LIMIT 0").then(() => true, () => false) : false;
const tag = `offline-acct-${randomUUID().slice(0, 8)}`;
let repA = "", repB = "", doctor = "", product = "";
const as = (id: string, name: string) => { state.user = { id, name, email: `${name}@t.test`, role: "sales_rep", product_ids: [product], product_name: null, job_title: "" }; };
const post = async (path: "visits" | "checkins", body: unknown, account?: string) => {
  const mod = path === "visits" ? await import("../src/app/api/visits/route") : await import("../src/app/api/visits/checkins/route");
  const res = await mod.POST(new Request(`http://localhost/api/${path}`, { method: "POST", headers: { "content-type": "application/json", ...(account ? { "x-es-account": account } : {}) }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};
const count = async (sql: string, params: unknown[]) => Number((await db!.query(sql, params)).rows[0].n);

beforeAll(async () => {
  if (!reachable) return;
  const user = async (n: string) => (await db!.query("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,'x','sales_rep') RETURNING id::text id", [n, `${n}@offline.test`])).rows[0].id as string;
  repA = await user(`${tag}-a`); repB = await user(`${tag}-b`);
  doctor = (await db!.query("INSERT INTO doctors(name) VALUES($1) RETURNING id::text id", [`${tag} doctor`])).rows[0].id;
  product = (await db!.query("INSERT INTO products(name, active) VALUES($1, true) RETURNING id::text id", [`${tag} product`])).rows[0].id;
});
afterAll(async () => {
  if (reachable) {
    await db!.query("DELETE FROM visit_checkins WHERE rep_id = ANY($1::uuid[])", [[repA, repB]]);
    await db!.query("DELETE FROM visit_items WHERE visit_id IN (SELECT id FROM visits WHERE sales_rep_id = ANY($1::uuid[]))", [[repA, repB]]);
    await db!.query("DELETE FROM visit_presented_products WHERE visit_id IN (SELECT id FROM visits WHERE sales_rep_id = ANY($1::uuid[]))", [[repA, repB]]);
    await db!.query("DELETE FROM visits WHERE sales_rep_id = ANY($1::uuid[])", [[repA, repB]]);
    await db!.query("DELETE FROM products WHERE id=$1", [product]);
    await db!.query("DELETE FROM doctors WHERE id=$1", [doctor]);
    await db!.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [[repA, repB]]);
  }
  await db?.end();
});

/** One visit per doctor per day: what earlier tests recorded moves to the day before. */
const earlierDay = () => db!.query("UPDATE visits SET visited_at = visited_at - interval '1 day' WHERE sales_rep_id=$1", [repA]);

describe.skipIf(!reachable)("queued work and the signed-in account (PostgreSQL)", () => {
  const visit = (key: string) => ({ doctorId: doctor, notes: "زيارة محفوظة على الجهاز للاختبار", status: "completed", idempotencyKey: key, visitedAt: new Date().toISOString(),
    presentedProducts: [{ productId: product, reaction: "interested" }], sampleItems: [{ productId: product, quantity: 2, purpose: "personal_use" }] });

  it("a visit saved by rep A is refused while rep B is signed in, and nothing is recorded", async () => {
    as(repB, "b");
    const key = randomUUID();
    const r = await post("visits", visit(key), repA);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("account_mismatch");
    expect(await count("SELECT count(*) n FROM visits WHERE idempotency_key=$1", [key])).toBe(0);
  });
  it("a check-in saved by rep A is refused while rep B is signed in", async () => {
    as(repB, "b");
    const key = randomUUID();
    const r = await post("checkins", { doctorId: doctor, clientKey: key, checkedInAt: new Date().toISOString() }, repA);
    expect(r.status).toBe(409);
    expect(await count("SELECT count(*) n FROM visit_checkins WHERE client_key=$1", [key])).toBe(0);
  });
  it("the same visit sent three times (lost answers, two tabs) is one visit with one set of samples", async () => {
    as(repA, "a");
    const key = randomUUID();
    const first = await post("visits", visit(key), repA);
    const again = await Promise.all([post("visits", visit(key), repA), post("visits", visit(key), repA)]);
    expect(first.status).toBe(201);
    expect(again.map(r => [r.status, r.body.id, r.body.duplicate])).toEqual([[200, first.body.id, true], [200, first.body.id, true]]);
    expect(await count("SELECT count(*) n FROM visits WHERE sales_rep_id=$1 AND idempotency_key=$2", [repA, key])).toBe(1);
    expect(await count("SELECT COALESCE(sum(quantity),0) n FROM visit_items WHERE visit_id=$1 AND kind='sample'", [first.body.id])).toBe(2);
    expect(await count("SELECT count(*) n FROM visit_presented_products WHERE visit_id=$1", [first.body.id])).toBe(1);
  });
  it("a check-in sent before its visit gives the visit its time; the re-sent check-in is recorded once", async () => {
    as(repA, "a"); await earlierDay();
    const clientKey = randomUUID(), arrived = new Date(Date.now() - 40 * 60 * 1000).toISOString();
    const c1 = await post("checkins", { doctorId: doctor, clientKey, checkedInAt: arrived }, repA);
    const c2 = await post("checkins", { doctorId: doctor, clientKey, checkedInAt: arrived }, repA);
    expect([c1.status, c2.status]).toEqual([201, 200]);
    const v = await post("visits", visit(randomUUID()), repA);
    expect(v.status).toBe(201);
    const row = (await db!.query("SELECT v.visited_at, k.visit_id::text visit_id FROM visits v JOIN visit_checkins k ON k.visit_id=v.id WHERE v.id=$1", [v.body.id])).rows[0];
    expect(row.visit_id).toBe(v.body.id);
    expect(new Date(row.visited_at).toISOString()).toBe(arrived);
    expect(await count("SELECT count(*) n FROM visit_checkins WHERE rep_id=$1 AND client_key=$2", [repA, clientKey])).toBe(1);
  });
  it("a request without the account header (older builds) still works", async () => {
    as(repA, "a"); await earlierDay();
    expect((await post("visits", visit(randomUUID()))).status).toBe(201);
  });
});
