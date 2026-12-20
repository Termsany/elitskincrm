/**
 * The one guard for tests that write to PostgreSQL. A database is used only when it is clearly a disposable one:
 *   - reached over the local unix socket or loopback (never a remote host), and
 *   - named like a test database: crm2, crm_s<N>…, crm_ci…, or anything ending in _test / _ci.
 * Anything else — a production URL, a shared host, a missing variable — is skipped, with the reason reported.
 */
export type DbGuard = { ok: boolean; reason: string; database: string };

const TEST_NAME = /^(?:crm2|crm_s\d+\w*|crm_ci\w*|\w+_(?:test|ci))$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isolatedDb(url: string | undefined = process.env.DATABASE_URL): DbGuard {
  if (!url) return { ok: false, reason: "DATABASE_URL is not set", database: "" };
  let u: URL;
  // a socket URL has no hostname (postgresql://user@/db?host=/dir), which URL() refuses: give it a marker one
  const viaSocket = /^[a-z]+:\/\/[^/@]*@?\//i.test(url);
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

/** True when the tests may write to the configured database. */
export const TEST_DB = isolatedDb();
/** Suite title suffix that carries the skip reason into the reporter's output. */
export const dbSkipNote = TEST_DB.ok ? "" : ` [skipped: ${TEST_DB.reason}]`;
