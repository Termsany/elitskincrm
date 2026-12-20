import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";

/**
 * «تاريخ السريان» of sample custody, in «الميدان» and in what it tells «المالية» (/api/shared/custody):
 * a period is cut by when a move was recorded, never by the date typed on it, so a back-dated handover cannot reopen a
 * settled period; `used` counts visit samples from the recorded first issue (`used_from`); samples no period counts are
 * shown apart (`unplaced`). One connection, everything rolled back.
 */
const h = vi.hoisted(() => ({ c: null as pg.PoolClient | null }));
vi.mock("@/lib/db", () => {
  const query = (t: string, v?: unknown[]) => h.c!.query(t, v);
  return { query, pool: { query } };
});

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM custody_moves LIMIT 0").then(() => true, () => false) : false;

type Line = { issued: number; returned: number; adjusted: number; used: number; balance: number; unplaced?: number };
type Exported = Line & { rep_name: string; product_id: string; since: string | null; used_from?: string | null };

describe.skipIf(!reachable)("sample custody: which date counts (rolled back)", async () => {
  const { custodyState } = await import("@/lib/custody");
  const route = await import("@/app/api/shared/custody/route");
  const ids = {} as Record<"rep" | "owner" | "product" | "doctor", string>;
  const one = async (sql: string, v: unknown[] = []) => (await h.c!.query(sql, v)).rows[0]?.id as string;
  /** A product move dated `date` (what the owner typed) and recorded at `at` (when he saved it). */
  const move = (dir: string, date: string, at: string, qty: number) => one(
    "INSERT INTO custody_moves(rep_id,kind,direction,move_date,product_id,qty,note,created_by,created_at) VALUES($1,'product',$2,$3::date,$4,$5,'',$6,$7::timestamptz) RETURNING id",
    [ids.rep, dir, date, ids.product, qty, ids.owner, at]);
  /** A visit made at `at` with `qty` samples; `synced` is when it reached the server (later for an offline visit). */
  const visit = async (at: string, qty: number, synced = at) => {
    const v = await one("INSERT INTO visits(doctor_id,sales_rep_id,visited_at,created_at,notes,status) VALUES($1,$2,$3,$4,'effective date visit','completed') RETURNING id", [ids.doctor, ids.rep, at, synced]);
    return one("INSERT INTO visit_items(visit_id,product_id,kind,quantity,sample_purpose,created_at) VALUES($1,$2,'sample',$3,'personal_use',$4) RETURNING id", [v, ids.product, qty, synced]);
  };
  const line = async (): Promise<Line | undefined> => (await custodyState(h.c!, ids.rep)).products[0];
  const exported = async (): Promise<Exported | undefined> => {
    process.env.SHARED_API_KEY = "test-shared-key";
    const res = await route.GET(new Request("http://localhost/api/shared/custody?from=2026-01-01", { headers: { "x-api-key": "test-shared-key" } }));
    expect(res.status).toBe(200);
    return ((await res.json()) as { balances: Exported[] }).balances.find(b => b.product_id === ids.product);
  };
  const isolated = (fn: () => Promise<void>) => async () => {
    await h.c!.query("SAVEPOINT one_test");
    try { await fn(); } finally { await h.c!.query("ROLLBACK TO SAVEPOINT one_test"); }
  };

  beforeAll(async () => {
    h.c = await db!.connect();
    await h.c.query("BEGIN");
    ids.owner = await one("INSERT INTO users(name,email,password_hash,role) VALUES('Eff Owner','eff-owner@test.local','x','admin') RETURNING id");
    ids.rep = await one("INSERT INTO users(name,email,password_hash,role) VALUES('Eff Rep','eff-rep@test.local','x','sales_rep') RETURNING id");
    ids.product = await one("INSERT INTO products(name) VALUES('effective-date-product') RETURNING id");
    ids.doctor = await one("INSERT INTO doctors(name) VALUES('Effective Date Doctor') RETURNING id");
  });
  afterAll(async () => { await h.c?.query("ROLLBACK"); h.c?.release(); await db?.end(); });

  it("handed over on the 5th, recorded on the 10th, a visit on the 7th: usage counts from the recording, and the export says from when", isolated(async () => {
    await move("issue", "2026-11-05", "2026-11-10T09:00:00Z", 10);
    await visit("2026-11-07T08:00:00Z", 2); // before the handover was recorded
    await visit("2026-11-12T08:00:00Z", 1);
    // «الميدان»: unchanged by this work — the visit of the 7th is not custody usage
    expect(await line()).toMatchObject({ issued: 10, used: 1, balance: 9 });
    const out = await exported();
    expect(out).toMatchObject({ issued: 10, used: 1, balance: 9, since: "2026-11-05" });
    // new: the instant `used` starts at, so «المالية» does not have to guess it from `since`
    expect(out!.used_from).toBe("2026-11-10T09:00:00.000Z");
    expect(out!.unplaced).toBe(0);
  }));

  it("settled and handed over again on the same day with a back-dated date: the settled days are not reopened", isolated(async () => {
    await move("issue", "2026-11-01", "2026-11-01T08:00:00Z", 10);
    await visit("2026-11-03T08:00:00Z", 4);
    await visit("2026-11-10T09:00:00Z", 1);                           // the morning of the settlement: old period
    await move("settle", "2026-11-10", "2026-11-10T10:00:00Z", 5);     // 10 − 4 − 1
    await move("issue", "2026-11-05", "2026-11-10T12:00:00Z", 5);      // new handover, dated the 5th by mistake or on purpose
    await visit("2026-11-10T13:00:00Z", 2);                           // the afternoon: new period
    expect(await line()).toMatchObject({ issued: 5, used: 2, balance: 3 });
    const out = await exported();
    expect(out).toMatchObject({ issued: 5, used: 2, balance: 3 });
    // before: "2026-11-05" — «المالية» then took samples of the 5th–9th, already settled, out of the new handover
    expect(out!.since).toBe("2026-11-10");
    expect(out!.used_from).toBe("2026-11-10T12:00:00.000Z");
  }));

  it("rejecting or editing a sample of a settled period changes neither the settlement nor the new period", isolated(async () => {
    await move("issue", "2026-11-01", "2026-11-01T08:00:00Z", 10);
    const old = await visit("2026-11-03T08:00:00Z", 4);
    const settle = await move("settle", "2026-11-10", "2026-11-10T10:00:00Z", 6);
    await move("issue", "2026-11-11", "2026-11-11T08:00:00Z", 5);
    await visit("2026-11-12T08:00:00Z", 2);
    const before = await line();
    expect(before).toMatchObject({ issued: 5, used: 2, balance: 3 });
    await h.c!.query("UPDATE visit_items SET approval_status='rejected' WHERE id=$1", [old]);
    expect(await line()).toMatchObject({ issued: 5, used: 2, balance: 3 });
    await h.c!.query("UPDATE visit_items SET approval_status='approved', quantity=9 WHERE id=$1", [old]);
    expect(await line()).toMatchObject({ issued: 5, used: 2, balance: 3 });
    expect((await h.c!.query("SELECT qty FROM custody_moves WHERE id=$1", [settle])).rows[0].qty).toBe(6);
    expect((await exported())).toMatchObject({ issued: 5, used: 2, balance: 3, since: "2026-11-11" });
  }));

  it("a visit synced late — made before the settlement, received after it — is counted by no period and is shown apart", isolated(async () => {
    await move("issue", "2026-11-01", "2026-11-01T08:00:00Z", 10);
    await visit("2026-11-03T08:00:00Z", 4);
    await move("settle", "2026-11-10", "2026-11-10T10:00:00Z", 6);
    await move("issue", "2026-11-11", "2026-11-11T08:00:00Z", 5);
    await visit("2026-11-12T08:00:00Z", 2);
    await visit("2026-11-08T08:00:00Z", 3, "2026-11-13T07:00:00Z"); // offline on the 8th, reached the server on the 13th
    const l = await line();
    // the balance does not move on its own (no closed period is reopened, the open one is not charged for old days) …
    expect(l).toMatchObject({ issued: 5, used: 2, balance: 3 });
    // … but the 3 units are named, here and for «المالية», so the owner can settle them with an adjustment
    expect(l!.unplaced).toBe(3);
    expect((await exported())!.unplaced).toBe(3);
    // an on-time visit of the old period is not "unplaced": the settlement already counted it
    await h.c!.query("DELETE FROM visits WHERE sales_rep_id=$1 AND created_at='2026-11-13T07:00:00Z'", [ids.rep]);
    expect((await line())!.unplaced).toBe(0);
  }));
});
