import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DB } from "./helpers/test-db";
import { closeTx, dbMock, openTx } from "./helpers/rollback-db";

vi.mock("@/lib/db", () => dbMock());

/**
 * Closing a month: the figures are kept as they were, a closed month's targets do not move, reopening needs a reason and
 * the next close is a new version beside the old one.
 */
describe.skipIf(!TEST_DB.ok)("period close (PostgreSQL)", () => {
  let c: Awaited<ReturnType<typeof openTx>>; const id: Record<string, string> = {};
  const owner = () => ({ id: id.owner, role: "admin" }), manager = () => ({ id: id.owner, role: "admin", manager: true }), rep = () => ({ id: id.rep, role: "sales_rep" });
  const TODAY = "2031-03-10", JAN = "2031-01", FEB = "2031-02", YEAR = 2031;

  beforeAll(async () => {
    c = await openTx();
    id.owner = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('PC Owner','pc-owner@test.local','x','admin') RETURNING id")).rows[0].id;
    id.rep = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('PC Rep','pc-rep@test.local','x','sales_rep') RETURNING id")).rows[0].id;
    await c.query("INSERT INTO daftra_products(id,name,list_price) VALUES(880010,'PC Product',100)");
    id.product = (await c.query("INSERT INTO products(name,daftra_product_id,rep_id) VALUES('PC-PRODUCT',880010,$1) RETURNING id", [id.rep])).rows[0].id;
  });
  afterAll(async () => { await closeTx(); });

  it("only the owner closes, and only a month that has ended", async () => {
    const P = await import("@/lib/period-close");
    await expect(P.closeMonth(manager(), JAN, { today: TODAY })).rejects.toMatchObject({ status: 403 });
    await expect(P.closeMonth(rep(), JAN, { today: TODAY })).rejects.toMatchObject({ status: 403 });
    await expect(P.closeMonth(owner(), "2031-03", { today: TODAY })).rejects.toMatchObject({ status: 409 });
    await expect(P.closeMonth(owner(), "2031-13", { today: TODAY })).rejects.toMatchObject({ status: 400 });
    expect((await P.closedMonths()).has(JAN)).toBe(false);
  });

  it("a closed month keeps its target: the month, its clinics and an annual change leave it as it was closed", async () => {
    const P = await import("@/lib/period-close"), T = await import("@/lib/targets");
    await T.setAnnual(owner(), { year: YEAR, product_id: id.product, basis: "amount", value: 12000 }, TODAY);   // 1,000 a month, all automatic
    const closed = await P.closeMonth(owner(), JAN, { today: TODAY, report: { kept: "report" } });
    expect(closed).toMatchObject({ month: JAN, version: 1 });
    expect(closed.figures.company_target).toBe(1000);
    expect(closed.figures.reps.find(r => r.rep_id === id.rep)?.target).toBe(1000);
    await expect(P.closeMonth(owner(), JAN, { today: TODAY })).rejects.toMatchObject({ status: 409 });
    // the month and its clinics are refused, for the owner too
    await expect(T.setMonths(owner(), { year: YEAR, product_id: id.product, months: [{ month: JAN, basis: "amount", value: 500 }] }, TODAY)).rejects.toMatchObject({ status: 409 });
    await expect(T.setRepMonth(owner(), { rep_id: id.rep, month: JAN, amount: 500 }, TODAY)).rejects.toMatchObject({ status: 409 });
    await expect(T.setAnnual(owner(), { year: YEAR, product_id: id.product, delete: true, reason: "حذف للاختبار" }, TODAY)).rejects.toMatchObject({ status: 409 });
    // the annual target doubles: January stays 1,000 and the eleven open months share the rest
    const dry = await T.setAnnual(owner(), { year: YEAR, product_id: id.product, basis: "amount", value: 24000, dry: true }, TODAY);
    expect(dry.closed_kept).toEqual([JAN]);
    expect(dry.months.some(m => m.month === JAN)).toBe(false);
    await T.setAnnual(owner(), { year: YEAR, product_id: id.product, basis: "amount", value: 24000, reason: "رفع الهدف بعد الإقفال" }, TODAY);
    const plan = (await T.yearPlans(YEAR, await T.productList(id.rep))).get(id.product)!;
    expect(plan.months.find(m => m.month === JAN)!.amount).toBe(1000);
    expect(plan.months.find(m => m.month === FEB)!.amount).toBeCloseTo(23000 / 11, 1);
    expect(Math.round(plan.months.reduce((s, m) => s + (m.amount ?? 0), 0))).toBe(24000);
    // an open month still takes a change
    await T.setMonths(owner(), { year: YEAR, product_id: id.product, months: [{ month: FEB, basis: "amount", value: 3000 }] }, TODAY);
  });

  it("reopening needs a reason, keeps the closed version, and the next close is a new version", async () => {
    const P = await import("@/lib/period-close");
    await expect(P.reopenMonth(owner(), JAN, " ")).rejects.toMatchObject({ status: 400 });
    await expect(P.reopenMonth(manager(), JAN, "سبب كافٍ")).rejects.toMatchObject({ status: 403 });
    expect(await P.reopenMonth(owner(), JAN, "إشعار دائن بعد الإقفال")).toMatchObject({ version: 1 });
    await expect(P.reopenMonth(owner(), JAN, "مرة ثانية")).rejects.toMatchObject({ status: 409 });
    expect(await P.closeOf(JAN)).toBeNull();
    const v1 = await P.closeVersion(JAN, 1);
    expect(v1).toMatchObject({ in_force: false, snapshot: { report: { kept: "report" }, figures: { company_target: 1000 } } });
    const again = await P.closeMonth(owner(), JAN, { today: TODAY });
    expect(again.version).toBe(2);
    const row = (await P.closeList(TODAY)).find(r => r.month === JAN)!;
    expect(row).toMatchObject({ state: "closed", version: 2 });
    expect(row.history.map(h => h.version)).toEqual([2, 1]);
    expect(row.history[1]).toMatchObject({ reopen_reason: "إشعار دائن بعد الإقفال" });
    const log = await c.query("SELECT action FROM audit_logs WHERE entity='period' AND entity_id=$1 ORDER BY created_at, action", [JAN]);
    expect(log.rows.map(r => r.action).sort()).toEqual(["close_period", "close_period", "reopen_period"]);
  });
});
