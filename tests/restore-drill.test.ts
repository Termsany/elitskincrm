import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

const has = (cmd: string) => spawnSync(cmd, ["--version"], { stdio: "ignore" }).status === 0;
const tools = has("pg_dump") && has("psql");
const note = TEST_DB.ok ? (tools ? "" : " [skipped: pg_dump / psql are not installed]") : dbSkipNote;
const drill = (...args: string[]) => {
  const r = spawnSync("bash", ["scripts/restore-drill.sh", ...args], { encoding: "utf8", env: process.env });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
};

// scripts/restore-drill.sh backs the test database and a set of attachment files up the way the server's backup
// scripts do, restores both into a scratch database / directory, and compares them.
describe.skipIf(!TEST_DB.ok || !tools)(`a backup restores to the same database and attachments${note}`, () => {
  it("database (every table: count and checksum), schema and attachment files match after a restore", () => {
    const r = drill("--fixture");
    expect(r.out).toContain("database: MATCH");
    expect(r.out).toContain("schema: MATCH");
    expect(r.out).toContain("attachments: MATCH (2 file(s), same sha256)");
    expect(r.out).toMatch(/references: MATCH/);
    expect(r.status).toBe(0);
  }, 120_000);
  it("a restore that differs by one row and one file is reported and fails", () => {
    const r = drill("--fixture", "--tamper");
    expect(r.out).toContain("database: MISMATCH in 1 table(s): expenses");
    expect(r.out).toContain("attachments: MISMATCH");
    expect(r.status).toBe(1);
  }, 120_000);
});

describe("the restore drill never touches a real database", () => {
  it("refuses a production-looking DATABASE_URL before doing anything", () => {
    const r = spawnSync("bash", ["scripts/restore-drill.sh", "--fixture"], { encoding: "utf8", env: { ...process.env, DATABASE_URL: "postgresql://elite_crm:x@db.internal:5432/elite_crm" } });
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toContain("refusing to run");
  });
});
