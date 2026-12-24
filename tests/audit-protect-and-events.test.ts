import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DB } from "./helpers/test-db";
import { closeTx, dbMock, openTx } from "./helpers/rollback-db";

// Security hardening on PostgreSQL with synthetic rows: the audit log is append-only, the manager's search skips
// private library files, and security events are written without secrets.
vi.mock("@/lib/db", () => dbMock());

describe.skipIf(!TEST_DB.ok)("security hardening (PostgreSQL)", () => {
  let c: Awaited<ReturnType<typeof openTx>>; let owner = "";
  beforeAll(async () => {
    c = await openTx();
    owner = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Sec Owner','sec-owner@test.local','x','admin') RETURNING id")).rows[0].id;
  });
  afterAll(async () => { await closeTx(); });

  const refused = async (sql: string, args: unknown[] = []) => {
    await c.query("SAVEPOINT s");
    let msg = "";
    try { await c.query(sql, args); } catch (e) { msg = String((e as Error).message); }
    await c.query("ROLLBACK TO SAVEPOINT s");
    return msg;
  };

  it("audit_logs accepts new rows and refuses update, delete and truncate", async () => {
    const id = (await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'update','doctor','sec-1','x') RETURNING id", [owner])).rows[0].id;
    expect(await refused("UPDATE audit_logs SET details='changed' WHERE id=$1", [id])).toMatch(/append-only/);
    expect(await refused("DELETE FROM audit_logs WHERE id=$1", [id])).toMatch(/append-only/);
    expect(await refused("TRUNCATE audit_logs")).toMatch(/append-only/);
    expect((await c.query("SELECT details FROM audit_logs WHERE id=$1", [id])).rows[0].details).toBe("x");
  });

  it("deleting a user still works: his rows stay, without the actor", async () => {
    const u = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Sec Gone','sec-gone@test.local','x','sales_rep') RETURNING id")).rows[0].id;
    const id = (await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id) VALUES($1,'create','visit','sec-2') RETURNING id", [u])).rows[0].id;
    await c.query("DELETE FROM users WHERE id=$1", [u]);
    expect((await c.query("SELECT actor_id, action FROM audit_logs WHERE id=$1", [id])).rows[0]).toEqual({ actor_id: null, action: "create" });
  });

  it("the sales manager's search does not return private library files", async () => {
    const { globalSearch } = await import("@/lib/admin-dashboard");
    await c.query(`INSERT INTO library_files(owner_id, name, folder, mime, size_bytes, data, sha256, visibility) VALUES
      ($1,'SecProbe private letter.pdf','خاص','application/pdf',1,'\\x00','sec-probe-1','private'),
      ($1,'SecProbe team brochure.pdf','عام','application/pdf',1,'\\x00','sec-probe-2','team')`, [owner]);
    const titles = async (manager: boolean) => (await globalSearch("SecProbe", manager)).filter(r => r.kind === "file").map(r => r.title).sort();
    expect(await titles(false)).toEqual(["SecProbe private letter.pdf", "SecProbe team brochure.pdf"]);
    expect(await titles(true)).toEqual(["SecProbe team brochure.pdf"]);
  });

  it("security events keep the kind, the address and the path only", async () => {
    const { securityEvent, accessDenied } = await import("@/lib/security-log");
    await securityEvent("login_failed", owner, { ip: "203.0.113.9" });
    await accessDenied(owner, "/api/admin/payroll", "GET");
    await accessDenied(owner, "/api/admin/payroll", "GET");   // the repeat within ten minutes is not written again
    const rows = (await c.query("SELECT action, details FROM audit_logs WHERE entity='security' AND actor_id=$1 ORDER BY created_at, action", [owner])).rows;
    expect(rows.map(r => r.action).sort()).toEqual(["access_denied", "login_failed"]);
    expect(rows.map(r => r.details).join(" ")).not.toMatch(/password|token|cookie/i);
  });
});

describe("stored secrets", () => {
  it("are not encrypted with a constant key in production", async () => {
    const { encryptSecret } = await import("@/lib/secret-box");
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("AI_SETTINGS_SECRET", ""); vi.stubEnv("CRON_SECRET", ""); vi.stubEnv("DATABASE_URL", "");
    expect(() => encryptSecret("synthetic")).toThrow();
    vi.stubEnv("CRON_SECRET", "a-server-secret-long-enough");
    expect(encryptSecret("synthetic")).toMatch(/\./);
    vi.unstubAllEnvs();
  });
});
