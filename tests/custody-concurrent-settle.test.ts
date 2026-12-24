import { describe, expect, it, vi } from "vitest";
import pg from "pg";

/**
 * Two settlements of the same custody at the same moment, on two real connections: one closes the period, the other
 * finds nothing open. This cannot run inside one rolled-back transaction, so it commits to the database and removes
 * its own rows afterwards — and therefore runs only against a local throwaway PostgreSQL (socket or localhost), never
 * against anything else. No notification is sent.
 */
vi.mock("@/lib/notifications/notify", () => ({ notify: async () => ({ written: 0, created: 0 }) }));

const url = process.env.DATABASE_URL ?? "";
const LOCAL = /[?&]host=\/var\/run\/postgresql/.test(url) || /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const db = LOCAL ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM custody_moves LIMIT 0").then(() => true, () => false) : false;

describe.skipIf(!reachable)("concurrent custody settlement (local database, committed and cleaned up)", () => {
  it("one of two simultaneous settlements wins; the other is refused with 409 and writes nothing", async () => {
    const { recordCustody, custodyState } = await import("@/lib/custody");
    const { pool } = await import("@/lib/db");
    const tag = `settle-race-${Date.now()}`;
    const one = async (sql: string, v: unknown[]) => (await db!.query(sql, v)).rows[0].id as string;
    const owner = await one("INSERT INTO users(name,email,password_hash,role) VALUES('Race Owner',$1,'x','admin') RETURNING id", [`${tag}-o@test.local`]);
    const rep = await one("INSERT INTO users(name,email,password_hash,role) VALUES('Race Rep',$1,'x','sales_rep') RETURNING id", [`${tag}-r@test.local`]);
    const product = await one("INSERT INTO products(name, rep_id) VALUES($1, $2) RETURNING id", [tag, rep]);
    try {
      await recordCustody(owner, { kind: "cash", action: "issue", repId: rep, amount: 1000 });
      await recordCustody(owner, { kind: "product", action: "issue", repId: rep, productId: product, qty: 10 });
      for (const kind of ["cash", "product"] as const) {
        const settle = () => recordCustody(owner, { kind, action: "settle", repId: rep });
        const out = await Promise.allSettled([settle(), settle(), settle()]);
        expect(out.filter(r => r.status === "fulfilled"), kind).toHaveLength(1);
        const refused = out.filter((r): r is PromiseRejectedResult => r.status === "rejected");
        expect(refused, kind).toHaveLength(2);
        for (const r of refused) expect(r.reason, kind).toMatchObject({ status: 409 });
        const rows = (await db!.query("SELECT amount::float8 amount, qty FROM custody_moves WHERE rep_id=$1 AND kind=$2 AND direction='settle'", [rep, kind])).rows;
        expect(rows, kind).toEqual([kind === "cash" ? { amount: 1000, qty: null } : { amount: null, qty: 10 }]);
      }
      const s = await custodyState(pool, rep);
      expect(s.cash).toMatchObject({ balance: 0, entries: 0 });
      expect(s.products).toEqual([]);
    } finally {
      await db!.query("DELETE FROM audit_logs WHERE actor_id=$1", [owner]);
      await db!.query("DELETE FROM custody_moves WHERE rep_id=$1", [rep]);
      await db!.query("DELETE FROM products WHERE id=$1", [product]);
      await db!.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [[owner, rep]]);
      await pool.end();
    }
  });
  it("closes the pool", async () => { await db!.end(); });
});
