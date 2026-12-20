import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { ownerAt } from "@/lib/owner-history";

/* ───────────── the rule (pure) ───────────── */
describe("ownerAt: the owner of a product in a month", () => {
  const rows = [{ valid_from: "2000-01-01", rep_id: "A" }, { valid_from: "2026-07-01", rep_id: "B" }];
  it("a month takes the latest row starting on or before it", () => {
    expect(ownerAt(rows, "2026-06", "B")).toBe("A");
    expect(ownerAt(rows, "2026-07", "B")).toBe("B");
    expect(ownerAt(rows, "2027-03", "B")).toBe("B");
  });
  it("a month before every row takes the earliest known owner; no rows → the current owner", () => {
    expect(ownerAt([{ valid_from: "2026-05-01", rep_id: "A" }], "2026-01", "B")).toBe("A");
    expect(ownerAt([], "2026-01", "B")).toBe("B");
  });
  it("a product left without an owner from a month has none from then on", () => {
    expect(ownerAt([...rows, { valid_from: "2026-10-01", rep_id: null }], "2026-11", null)).toBeNull();
  });
});

/* ───────────── against PostgreSQL: the export «المالية» copies, everything rolled back ───────────── */
const h = vi.hoisted(() => ({ c: null as pg.PoolClient | null }));
vi.mock("@/lib/db", () => {
  const query = (t: string, v?: unknown[]) => h.c!.query(t, v);
  let n = 0;
  const transaction = async <T,>(fn: (c: pg.PoolClient) => Promise<T>) => {
    const sp = `t${++n}`;
    await h.c!.query(`SAVEPOINT ${sp}`);
    try { const out = await fn(h.c!); await h.c!.query(`RELEASE SAVEPOINT ${sp}`); return out; }
    catch (e) { await h.c!.query(`ROLLBACK TO SAVEPOINT ${sp}`); throw e; }
  };
  return { query, transaction, pool: { query, connect: async () => Object.assign(Object.create(h.c!), { release: () => {} }) } };
});
vi.mock("@/lib/shared-key", () => ({ sharedKeyOk: (req: Request) => req.headers.get("x-api-key") === "k" }));

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM product_owner_history LIMIT 0").then(() => true, () => false) : false;

type Row = { month: string; product_id: string; rep_name: string | null; rep_id: string | null; product_active: boolean; target: number };
describe.skipIf(!reachable)("shared/targets keeps each month's owner (rolled back)", async () => {
  const route = await import("@/app/api/shared/targets/route");
  const T = await import("@/lib/targets");
  const ids = {} as Record<"owner" | "hend" | "hend2" | "sara" | "p1" | "p2" | "stopped", string>;
  const get = async (qs: string, key = "k") => route.GET(new Request(`http://crm/api/shared/targets?${qs}`, { headers: { "x-api-key": key } }));
  const rows = async (qs: string) => ((await (await get(qs)).json()) as { targets: Row[] }).targets;

  beforeAll(async () => {
    h.c = await db!.connect();
    const q = (s: string, v: unknown[] = []) => h.c!.query(s, v).then(r => r.rows[0]?.id as string);
    await h.c.query("BEGIN");
    // hide whatever products the local copy has, so only this test's rows are exported
    await h.c.query("UPDATE products SET active=false");
    ids.owner = await q("INSERT INTO users(name,email,password_hash,role) VALUES('OH Owner','oh-owner@test.local','x','admin') RETURNING id");
    ids.hend = await q("INSERT INTO users(name,email,password_hash,role) VALUES('هند','oh-hend@test.local','x','sales_rep') RETURNING id");
    ids.hend2 = await q("INSERT INTO users(name,email,password_hash,role) VALUES('هند ','oh-hend2@test.local','x','sales_rep') RETURNING id"); // a similar name
    ids.sara = await q("INSERT INTO users(name,email,password_hash,role) VALUES('سارة','oh-sara@test.local','x','sales_rep') RETURNING id");
    ids.p1 = await q("INSERT INTO products(name, rep_id) VALUES('OH منتج 1',$1) RETURNING id", [ids.hend]);
    ids.p2 = await q("INSERT INTO products(name, rep_id) VALUES('OH منتج 2',$1) RETURNING id", [ids.hend2]);
    ids.stopped = await q("INSERT INTO products(name, rep_id, active) VALUES('OH موقوف',$1,false) RETURNING id", [ids.sara]);
    for (const p of [ids.p1, ids.p2, ids.stopped]) {
      await h.c.query("INSERT INTO product_owner_history(product_id, valid_from, rep_id) SELECT id, DATE '2000-01-01', rep_id FROM products WHERE id=$1", [p]);
      for (const y of [2026, 2027]) await h.c.query("INSERT INTO sales_targets(product_id, year, basis, value) VALUES($1,$2,'amount',12000)", [p, y]);
    }
  });
  afterAll(async () => { await h.c?.query("ROLLBACK"); h.c?.release(); await db?.end(); });

  it("keeps the server limit: 24 months answer, 25 are refused; no key is refused", async () => {
    expect((await get("from=2026-01&to=2027-12")).status).toBe(200);
    expect((await get("from=2026-01&to=2028-01")).status).toBe(400);
    expect((await get("from=2026-01&to=2026-02", "bad")).status).toBe(403);
  });

  it("sends the stable rep id with the name; similar names stay apart", async () => {
    const r = await rows("from=2026-01&to=2026-12");
    const p1 = r.filter(x => x.product_id === ids.p1), p2 = r.filter(x => x.product_id === ids.p2);
    expect(p1.length).toBe(12);
    expect(p1.every(x => x.rep_id === ids.hend && x.rep_name === "هند" && x.product_active)).toBe(true);
    expect(p2.every(x => x.rep_id === ids.hend2 && x.rep_name === "هند ")).toBe(true);
  });

  it("moving a product to another rep keeps the months before the move with the old owner", async () => {
    // the move is recorded from the month it is made in; made here for 2026-07 to keep the test independent of today
    const { recordOwner } = await import("@/lib/owner-history");
    await h.c!.query("UPDATE products SET rep_id=$2 WHERE id=$1", [ids.p1, ids.sara]);
    await recordOwner(h.c!, ids.p1, ids.sara, ids.owner, "2026-07");
    const r = (await rows("from=2026-01&to=2026-12")).filter(x => x.product_id === ids.p1);
    expect(r.filter(x => x.month < "2026-07").every(x => x.rep_id === ids.hend)).toBe(true);
    expect(r.filter(x => x.month >= "2026-07").every(x => x.rep_id === ids.sara)).toBe(true);
  });

  it("a rep's rename changes the name but not the id, in every month", async () => {
    await h.c!.query("UPDATE users SET name='هند محمد' WHERE id=$1", [ids.hend2]);
    const r = (await rows("from=2026-01&to=2026-12")).filter(x => x.product_id === ids.p2);
    expect(r.every(x => x.rep_id === ids.hend2 && x.rep_name === "هند محمد")).toBe(true);
  });

  it("a stopped product is left out as before, and sent (marked) only when asked", async () => {
    expect((await rows("from=2026-01&to=2026-12")).some(x => x.product_id === ids.stopped)).toBe(false);
    const r = (await rows("from=2026-01&to=2026-12&include_inactive=1")).filter(x => x.product_id === ids.stopped);
    expect(r.length).toBe(12);
    expect(r.every(x => !x.product_active && x.rep_id === ids.sara)).toBe(true);
  });

  it("setProductOwner records the change from this month in the same transaction", async () => {
    const { riyadhMonth } = await import("@/lib/riyadh-day");
    await T.setProductOwner({ id: ids.owner, role: "admin" }, ids.p2, ids.sara);
    const hist = (await h.c!.query("SELECT to_char(valid_from,'YYYY-MM') m, rep_id::text FROM product_owner_history WHERE product_id=$1 ORDER BY valid_from", [ids.p2])).rows;
    expect(hist).toEqual([{ m: "2000-01", rep_id: ids.hend2 }, { m: riyadhMonth(), rep_id: ids.sara }]);
    // a second change in the same month replaces it
    await T.setProductOwner({ id: ids.owner, role: "admin" }, ids.p2, ids.hend);
    expect((await h.c!.query("SELECT count(*)::int n FROM product_owner_history WHERE product_id=$1", [ids.p2])).rows[0].n).toBe(2);
    // a refused change leaves no history
    await expect(T.setProductOwner({ id: ids.hend, role: "sales_rep" }, ids.p2, ids.sara)).rejects.toThrow();
    expect((await h.c!.query("SELECT count(*)::int n FROM product_owner_history WHERE product_id=$1", [ids.p2])).rows[0].n).toBe(2);
  });

  it("the rows are what «المالية» checks: one per (month, product), months inside the span", async () => {
    const r = await rows("from=2026-10&to=2027-03");
    const keys = r.map(x => `${x.month}|${x.product_id}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(r.every(x => x.month >= "2026-10" && x.month <= "2027-03" && typeof x.target === "number")).toBe(true);
  });
});
