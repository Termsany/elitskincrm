import { stripRealDb } from "./test-db";

/**
 * Runs before every test file (vitest setupFiles). Whatever a test file's own condition says, no test process keeps
 * the address of a database that is not a disposable test one.
 */
const removed = stripRealDb(process.env);
if (removed && !process.env.DB_GUARD_WARNED) {
  process.env.DB_GUARD_WARNED = "1";
  console.warn(`[tests] database tests are skipped: ${removed}`);
}
