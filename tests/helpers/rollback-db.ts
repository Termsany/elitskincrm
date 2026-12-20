import pg from "pg";
import { TEST_DB } from "./test-db";

/**
 * One connection, one transaction, rolled back at the end: nothing a test writes (rows, notifications, audit lines)
 * outlives it. Use as the "@/lib/db" mock:
 *   vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());
 * then `await openTx()` in beforeAll and `await closeTx()` in afterAll. Code under test that opens its own
 * transaction (pool.connect + BEGIN/COMMIT, or transaction()) gets a savepoint on the same connection instead.
 */
const state = { pool: null as pg.Pool | null, c: null as pg.PoolClient | null, n: 0 };

export async function openTx(): Promise<pg.PoolClient> {
  if (!TEST_DB.ok) throw new Error(`refusing to open a test transaction: ${TEST_DB.reason}`);
  state.pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  state.c = await state.pool.connect();
  await state.c.query("BEGIN");
  return state.c;
}
export async function closeTx() {
  if (state.c) { await state.c.query("ROLLBACK").catch(() => {}); state.c.release(); state.c = null; }
  await state.pool?.end(); state.pool = null;
}
const conn = () => { if (!state.c) throw new Error("openTx() was not called"); return state.c; };

type Values = unknown[] | undefined;
export function dbMock() {
  const query = (text: string, values?: Values) => conn().query(text, values);
  const transaction = async <T,>(fn: (c: pg.PoolClient) => Promise<T>) => {
    const sp = `sp_t${++state.n}`;
    await conn().query(`SAVEPOINT ${sp}`);
    try { const out = await fn(conn()); await conn().query(`RELEASE SAVEPOINT ${sp}`); return out; }
    catch (e) { await conn().query(`ROLLBACK TO SAVEPOINT ${sp}`); throw e; }
  };
  /** A "client" whose BEGIN / COMMIT / ROLLBACK become a savepoint of the outer transaction. */
  const connect = async () => {
    const sp = `sp_c${++state.n}`; let open = false;
    return {
      query: async (text: string, values?: Values) => {
        const verb = typeof text === "string" ? text.trim().replace(/;$/, "").toUpperCase() : "";
        if (verb === "BEGIN") { open = true; return conn().query(`SAVEPOINT ${sp}`); }
        if (verb === "COMMIT") { if (!open) return { rows: [], rowCount: 0 }; open = false; return conn().query(`RELEASE SAVEPOINT ${sp}`); }
        if (verb === "ROLLBACK") { if (!open) return { rows: [], rowCount: 0 }; open = false; await conn().query(`ROLLBACK TO SAVEPOINT ${sp}`); return conn().query(`RELEASE SAVEPOINT ${sp}`); }
        return conn().query(text, values);
      },
      release: () => {},
    };
  };
  return { query, transaction, pool: { query, connect, end: async () => {} } };
}

/** Runs fn and undoes whatever it wrote, even when one of its statements failed (which would otherwise abort the transaction). */
export async function undone<T>(fn: () => Promise<T>): Promise<T> {
  const sp = `sp_u${++state.n}`;
  await conn().query(`SAVEPOINT ${sp}`);
  try { return await fn(); }
  finally { await conn().query(`ROLLBACK TO SAVEPOINT ${sp}`); await conn().query(`RELEASE SAVEPOINT ${sp}`); }
}
