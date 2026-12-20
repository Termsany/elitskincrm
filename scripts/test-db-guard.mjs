// The one rule for "is this a disposable test database?", shared by the tests (tests/helpers/test-db.ts) and by the
// scripts that write test data (scripts/test-seed.mjs, scripts/restore-drill.mjs).
// A database qualifies only when it is
//   - reached over the local unix socket or loopback (never a remote host), and
//   - named like a test database: crm2, crm_s<N>…, crm_ci…, or anything ending in _test / _ci / _restore.
// Anything else — a production URL, a shared host, a missing variable — does not, and the reason is returned.

const TEST_NAME = /^(?:crm2|crm_s\d+\w*|crm_ci\w*|\w+_(?:test|ci|restore))$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** @param {string | undefined} url  @returns {{ ok: boolean, reason: string, database: string }} */
export function isolatedDb(url = process.env.DATABASE_URL) {
  if (!url) return { ok: false, reason: "DATABASE_URL is not set", database: "" };
  // a socket URL has no hostname (postgresql://user@/db?host=/dir), which URL() refuses: give it a marker one
  const viaSocket = /^[a-z]+:\/\/[^/@]*@?\//i.test(url);
  let u;
  try { u = new URL(viaSocket ? url.replace(/^([a-z]+:\/\/(?:[^/@]*@)?)\//i, "$1socket.invalid/") : url); }
  catch { return { ok: false, reason: "DATABASE_URL is not a valid URL", database: "" }; }
  if (!/^postgres(?:ql)?:$/.test(u.protocol)) return { ok: false, reason: "DATABASE_URL is not a PostgreSQL URL", database: "" };
  const database = decodeURIComponent(u.pathname.replace(/^\//, ""));
  // pg takes the socket directory from ?host=…; a hostname in the URL itself is a TCP host
  const socket = u.searchParams.get("host") || "";
  const local = viaSocket ? socket.startsWith("/") : LOOPBACK.has(u.hostname) && !socket;
  if (!local) return { ok: false, reason: "the database host is not the local socket or loopback", database };
  if (!TEST_NAME.test(database)) return { ok: false, reason: `database "${database}" is not named like a test database`, database };
  return { ok: true, reason: "", database };
}

const PG_ENV = ["DATABASE_URL", "PGHOST", "PGHOSTADDR", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD", "PGSERVICE"];
/**
 * Removes the address of any database that is not a disposable test one from `env` (DATABASE_URL and the PG* variables
 * `pg` falls back to), so a test that only asks "is a database configured?" skips instead of connecting.
 * Returns the reason when something was removed, else null.
 * @param {Record<string, string | undefined>} env  @returns {string | null}
 */
export function stripRealDb(env) {
  const guard = isolatedDb(env.DATABASE_URL || "");
  if (guard.ok) return null;
  const had = PG_ENV.some(k => !!env[k]);
  for (const k of PG_ENV) delete env[k];
  return had ? guard.reason : null;
}

/** For scripts: exits with a message unless DATABASE_URL is a disposable test database. */
export function requireIsolatedDb(what) {
  const g = isolatedDb();
  if (!g.ok) { console.error(`${what}: refusing to run — ${g.reason}.`); process.exit(2); }
  return g;
}
