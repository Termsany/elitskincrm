import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { auditWindow } from "@/lib/audit-log";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

describe("the audit filter", () => {
  it("ignores a bad entity or id and keeps the window between 1 and 365 days", () => {
    expect(auditWindow({ entity: "x'; DROP", actorId: "nope", days: 9999, page: -3 })).toEqual({ entity: null, actorId: null, days: 365, page: 1 });
    expect(auditWindow({})).toMatchObject({ days: 30, page: 1 });
    expect(auditWindow({ entity: "plan_item", days: 7, page: 2 })).toMatchObject({ entity: "plan_item", days: 7, page: 2 });
  });
});

describe.skipIf(!TEST_DB.ok)("the audit log reader (PostgreSQL)", () => {
  let c: Awaited<ReturnType<typeof openTx>>; let actor = "";
  beforeAll(async () => {
    c = await openTx();
    actor = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Audit Owner','audit-owner@test.local','x','admin') RETURNING id")).rows[0].id;
    // the log is append-only (migration 122); this rolled-back transaction clears it the way an operator would
    await c.query("SET LOCAL app.audit_maintenance = 'on'");
    await c.query("DELETE FROM audit_logs");
    await c.query("SET LOCAL app.audit_maintenance = 'off'");
    await c.query(`INSERT INTO audit_logs(actor_id, action, entity, entity_id, details, created_at) VALUES
      ($1,'weights','rep_score','','{"sales":60}', now() - interval '1 hour'),
      ($1,'update','doctor','d1','name', now() - interval '2 days'),
      (NULL,'delete','visit','v1','', now() - interval '40 days')`, [actor]);
  });
  afterAll(async () => { await closeTx(); });

  it("lists the changes newest first with who made them, inside the window", async () => {
    const { auditLog } = await import("@/lib/audit-log");
    const a = await auditLog({ days: 30 });
    expect(a.total).toBe(2);
    expect(a.rows.map(r => [r.action, r.entity, r.actor])).toEqual([["weights", "rep_score", "Audit Owner"], ["update", "doctor", "Audit Owner"]]);
    expect((await auditLog({ days: 90 })).total).toBe(3);
  });
  it("filters by entity and by user", async () => {
    const { auditLog } = await import("@/lib/audit-log");
    expect((await auditLog({ days: 90, entity: "doctor" })).rows.map(r => r.entity_id)).toEqual(["d1"]);
    expect((await auditLog({ days: 90, actorId: actor })).total).toBe(2);
    expect((await auditLog({ days: 90 })).entities).toEqual(["doctor", "rep_score", "visit"]);
  });
});
