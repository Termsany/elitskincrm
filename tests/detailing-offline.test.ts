import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

describe.skipIf(!TEST_DB.ok)(`a presentation sent late${dbSkipNote}`, () => {
  let db: typeof import("@/lib/db"); let rep = "", other = "", product = "", doctor = ""; const key = crypto.randomUUID();
  const started = "2026-12-01T08:00:00.000Z";
  const send = async (extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
    const { POST } = await import("@/app/api/detailing/route");
    const r = await POST(new Request("http://x", { method: "POST", headers, body: JSON.stringify({ doctorId: doctor, startedAt: started, endedAt: "2026-12-01T08:03:00.000Z", clientKey: key,
      views: [{ productId: product, brochureId: null, page: 1, seconds: 40 }, { productId: product, brochureId: null, page: 2, seconds: 20 }], reactions: { [product]: "interested" }, ...extra }) }));
    return { status: r.status, body: await r.json() };
  };
  const mine = async () => (await db.query<{ n: number; s: number; at: Date }>(`SELECT count(*)::int n, sum(seconds)::int s, min(started_at) at FROM detailing_sessions WHERE rep_id=$1 AND doctor_id=$2`, [rep, doctor])).rows[0];
  beforeAll(async () => {
    db = await import("@/lib/db");
    const id = async (m: string) => (await db.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [m])).rows[0].id;
    [rep, other] = [await id("rep1@test.local"), await id("rep2@test.local")];
    product = (await db.query<{ id: string }>("INSERT INTO products(name, active, rep_id) VALUES('عرض من غير اتصال', true, $1) RETURNING id", [rep])).rows[0].id;
    doctor = (await db.query<{ id: string }>("INSERT INTO doctors(name) VALUES('طبيب العرض المؤجل') RETURNING id")).rows[0].id;
    mocks.session.mockResolvedValue({ id: rep, role: "sales_rep", name: "مندوب", product_ids: [product] });
  });
  afterAll(async () => {
    await db.query("DELETE FROM detailing_sessions WHERE doctor_id=$1 OR client_key=$2", [doctor, `${key}-gone`]);
    await db.query("DELETE FROM doctors WHERE id=$1", [doctor]); await db.query("DELETE FROM products WHERE id=$1", [product]);
  });
  it("is stored once with the time it was shown, however many times it is sent", async () => {
    expect((await send()).body).toMatchObject({ ok: true }); expect((await send()).body).toEqual({ ok: true, duplicate: true });
    const m = await mine(); expect([m.n, m.s, m.at.toISOString()]).toEqual([1, 60, started]);
  });
  it("is refused under another rep's session, and a doctor deleted meanwhile does not lose it", async () => {
    expect(await send({ clientKey: crypto.randomUUID() }, { "x-es-account": other })).toMatchObject({ status: 409, body: { code: "account_mismatch" } });
    expect((await send({ clientKey: `${key}-gone`, doctorId: crypto.randomUUID() })).status).toBe(200);
    expect((await mine()).n).toBe(1);
  });
});
