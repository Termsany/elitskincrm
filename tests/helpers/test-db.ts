/**
 * The guard for tests that write to PostgreSQL. The rule itself lives in scripts/test-db-guard.mjs (the seed and the
 * restore drill use the same one): local socket or loopback only, and a test-style database name.
 */
import { isolatedDb, stripRealDb, type DbGuard } from "../../scripts/test-db-guard.mjs";

export { isolatedDb, stripRealDb, type DbGuard };
/** Whether the tests may write to the configured database, and why not. */
export const TEST_DB: DbGuard = isolatedDb();
/** Suite title suffix that carries the skip reason into the reporter's output. */
export const dbSkipNote = TEST_DB.ok ? "" : ` [skipped: ${TEST_DB.reason}]`;
