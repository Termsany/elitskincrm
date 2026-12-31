import { Pool, type PoolClient, type QueryResultRow } from 'pg';
const globalForDb = globalThis as unknown as { pool?: Pool };
export const pool = globalForDb.pool ?? new Pool({ connectionString: process.env.DATABASE_URL, max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000, statement_timeout: 120000 });
if (process.env.NODE_ENV !== 'production') globalForDb.pool = pool;
export async function query<T extends QueryResultRow>(text: string, values: unknown[] = []) { return pool.query<T>(text, values); }
/** Runs fn on one connection inside BEGIN … COMMIT; any error rolls the whole thing back. */
export async function transaction<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const out = await fn(c); await c.query('COMMIT'); return out; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
