import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";

/**
 * The rep score weights are dated versions: a change applies from the month it is made in, and the months before it
 * keep the weights they were scored with. Runs against PostgreSQL inside one transaction that is rolled back.
 */
vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

describe.skipIf(!TEST_DB.ok)("score weight versions (PostgreSQL)", () => {
  let c: Awaited<ReturnType<typeof openTx>>;
  const A = { plan: 30, coverage: 25, sales: 25, quality: 10, discipline: 10 };
  const B = { plan: 10, coverage: 10, sales: 60, quality: 10, discipline: 10 };
  const C = { plan: 0, coverage: 0, sales: 100, quality: 0, discipline: 0 };
  beforeAll(async () => {
    c = await openTx();
    await c.query("DELETE FROM rep_score_weight_versions");
    await c.query("INSERT INTO rep_score_weight_versions(valid_from, plan, coverage, sales, quality, discipline) VALUES('2000-01-01',30,25,25,10,10)");
  });
  afterAll(async () => { await closeTx(); });

  it("a change made in a month applies from that month; the months before keep the earlier weights", async () => {
    const { loadWeights, saveWeights } = await import("@/lib/rep-score");
    expect(await saveWeights(B, null, "2026-11")).toBe("2026-11");
    expect(await loadWeights("2026-10")).toEqual(A);
    expect(await loadWeights("2026-11")).toEqual(B);
    expect(await loadWeights("2027-03")).toEqual(B);
  });
  it("a second change in the same month wins for that month, and both stay in the history with who made them", async () => {
    const { loadWeights, saveWeights, weightHistory } = await import("@/lib/rep-score");
    const owner = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Weights Owner','weights-owner@test.local','x','admin') RETURNING id")).rows[0].id as string;
    await saveWeights(C, owner, "2026-11");
    expect(await loadWeights("2026-11")).toEqual(C);
    expect(await loadWeights("2026-10")).toEqual(A);
    const h = await weightHistory();
    expect(h.map(v => [v.from, v.sales])).toEqual([["2026-11", 100], ["2026-11", 60], ["2000-01", 25]]);
    expect(h[0].by).toBe("Weights Owner");
    // the single-row table still carries the last weights, and the change is in the audit log
    expect((await c.query("SELECT sales FROM rep_score_weights WHERE id=1")).rows[0].sales).toBe(100);
    expect(Number((await c.query("SELECT count(*) n FROM audit_logs WHERE action='weights' AND entity='rep_score'")).rows[0].n)).toBe(2);
  });
  it("with no version at all the single-row weights are used", async () => {
    const { loadWeights } = await import("@/lib/rep-score");
    await c.query("DELETE FROM rep_score_weight_versions");
    expect((await loadWeights("2026-11")).sales).toBe(100);
  });
});
