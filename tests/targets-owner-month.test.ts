import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";
import { openTx, closeTx } from "./helpers/rollback-db";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

/**
 * A product that moves to another rep: the months before the move keep their target with the rep who owned it then, next
 * to the sales that were frozen to him. Synthetic data, one transaction, rolled back.
 * PRODONE: 120,000 a year (10,000 a month), RepA until November 2026, RepB from December; 8,000 sold in November.
 */
describe.skipIf(!TEST_DB.ok)(`targets follow the product's owner in each month (rolled back)${dbSkipNote}`, async () => {
  const T = await import("@/lib/targets");
  const today = "2026-12-22", NOV = "2026-11", DEC = "2026-12";
  const ids = {} as Record<"a" | "b" | "p", string>;

  beforeAll(async () => {
    const c = await openTx();
    const q = (s: string, v: unknown[] = []) => c.query(s, v).then(r => r.rows[0]?.id as string);
    ids.a = await q("INSERT INTO users(name,email,password_hash,role) VALUES('RepA','om-repa@test.local','x','sales_rep') RETURNING id");
    ids.b = await q("INSERT INTO users(name,email,password_hash,role) VALUES('RepB','om-repb@test.local','x','sales_rep') RETURNING id");
    ids.p = await q("INSERT INTO products(name, rep_id) VALUES('PRODONE',$1) RETURNING id", [ids.b]);
    await c.query("INSERT INTO product_owner_history(product_id, valid_from, rep_id) VALUES($1,'2000-01-01',$2),($1,'2026-12-01',$3)", [ids.p, ids.a, ids.b]);
    await c.query("INSERT INTO sales_targets(product_id, year, basis, value) VALUES($1,2026,'amount',120000)", [ids.p]);
    await c.query("INSERT INTO daftra_item_products(item_key, product_id) VALUES('prodone item',$1)", [ids.p]);
    await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,client_id,client_name,net,total) VALUES(98100001,'OM-1','2026-11-10',98101,'ClinicOne',8000,9200)");
    await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,net) VALUES(98100001,1,'PRODONE item',8,8000)");
    // November is closed: its line was frozen to the owner of the time
    await c.query("INSERT INTO daftra_sales_attrib(invoice_id,line,month,product_id,rep_id,n) VALUES(98100001,1,'2026-11-01',$1,$2,1)", [ids.p, ids.a]);
  });
  afterAll(closeTx);

  const teamRow = async (month: string, rep: string) => (await T.teamView({ kind: "month", month }, today)).reps.find(r => r.rep_id === rep)!;

  it("«الفريق»: November's target is RepA's, beside his November sales; December's is RepB's", async () => {
    const a = await teamRow(NOV, ids.a), b = await teamRow(NOV, ids.b);
    expect([a.target.amount, a.sales.amount, a.pct]).toEqual([10000, 8000, 80]);
    expect([b.target.amount, b.sales.amount]).toEqual([0, 0]);
    expect((await teamRow(DEC, ids.a)).target.amount).toBe(0);
    expect((await teamRow(DEC, ids.b)).target.amount).toBe(10000);
  });

  it("month targets per rep (monthly report, system pulse, pace) and the team's month total", async () => {
    const t = await T.targetsByMonth([ids.a, ids.b], [NOV, DEC]);
    expect([t.get(NOV)!.get(ids.a), t.get(NOV)!.get(ids.b)]).toEqual([10000, 0]);
    expect([t.get(DEC)!.get(ids.a), t.get(DEC)!.get(ids.b)]).toEqual([0, 10000]);
    expect((await T.monthTargets([ids.a], NOV)).get(ids.a)).toBe(10000);
    const team = await T.companyMonthTargets(2026);
    expect([team.get(NOV), team.get(DEC)]).toEqual([10000, 10000]);
  });

  it("the year per rep: eleven months are RepA's, one is RepB's (annual report sheet, data gaps)", async () => {
    const y = await T.annualByRep(2026);
    expect([y.get(ids.a)?.amount, y.get(ids.b)?.amount]).toEqual([110000, 10000]);
    const { getDetailedReportData } = await import("@/lib/report-data");
    const sheet = (await getDetailedReportData(new URLSearchParams({ reportType: "sales", year: "2026" }))).sales as Array<{ rep_id: string; annual_sales_target: number; achieved: number }>;
    expect(sheet.find(r => r.rep_id === ids.a)).toMatchObject({ annual_sales_target: 110000, achieved: 8000 });
    expect(sheet.find(r => r.rep_id === ids.b)).toMatchObject({ annual_sales_target: 10000, achieved: 0 });
  });

  it("a product that never moved keeps its whole annual target with its rep", async () => {
    const c = (await import("./helpers/rollback-db")).dbMock();
    const p2 = (await c.query("INSERT INTO products(name, rep_id) VALUES('PRODTWO',$1) RETURNING id", [ids.b])).rows[0].id as string;
    await c.query("INSERT INTO sales_targets(product_id, year, basis, value) VALUES($1,2026,'amount',1000)", [p2]);
    expect((await T.annualByRep(2026, [ids.b])).get(ids.b)?.amount).toBe(11000);
    await c.query("DELETE FROM products WHERE id=$1", [p2]);
  });

  it("«المتابعة»: the rep sees the months he owned the product", async () => {
    const a = await T.followView(ids.a, { kind: "month", month: NOV }, today);
    expect([a.summary.target.amount, a.summary.sales.amount, a.summary.pct]).toEqual([10000, 8000, 80]);
    expect(a.products.find(p => p.id === ids.p)).toMatchObject({ target: { amount: 10000 }, sales: { amount: 8000 }, pct: 80 });
    expect(a.products.some(p => p.id === "other")).toBe(false);
    expect((await T.followView(ids.b, { kind: "month", month: NOV }, today)).summary.target.amount).toBe(0);
    expect((await T.followView(ids.a, { kind: "month", month: DEC }, today)).summary.target.amount).toBe(0);
    expect((await T.followView(ids.b, { kind: "month", month: DEC }, today)).summary.target.amount).toBe(10000);
    expect((await T.followView(ids.a, { kind: "year", year: 2026 }, today)).summary.target.amount).toBe(110000);
    expect((await T.followView(ids.b, { kind: "year", year: 2026 }, today)).summary.target.amount).toBe(10000);
    expect((await T.repMonthShare(ids.a, NOV, today))?.target.amount).toBe(10000);
  });

  it("«توزيع الهدف»: the year shows the product to both reps and says whose each month is; a month's clinics go with its owner", async () => {
    const ya = (await T.yearView(2026, ids.a, today)).products.find(p => p.id === ids.p)!;
    const yb = (await T.yearView(2026, ids.b, today)).products.find(p => p.id === ids.p)!;
    expect(ya.current).toBe(false); expect(yb.current).toBe(true);
    expect(ya.months.filter(c => c.mine).map(c => c.month)).toEqual(T.monthsOf(2026).slice(0, 11));
    expect(yb.months.filter(c => c.mine).map(c => c.month)).toEqual([DEC]);
    expect(ya.months.find(c => c.month === NOV)!.sales.amount).toBe(8000);
    // the owner's table of every product is unchanged: every month is listed as the product's
    expect((await T.yearView(2026, null, today)).products.find(p => p.id === ids.p)!.months.every(c => c.mine)).toBe(true);
    const has = async (rep: string, month: string) => (await T.monthView(rep, month, false, today)).products.some(p => p.id === ids.p);
    expect([await has(ids.a, NOV), await has(ids.b, NOV), await has(ids.a, DEC), await has(ids.b, DEC)]).toEqual([true, false, false, true]);
  });

  it("no owner history for a product: every month goes to its current rep, as before", async () => {
    const c = (await import("./helpers/rollback-db")).dbMock();
    await c.query("DELETE FROM product_owner_history WHERE product_id=$1", [ids.p]);
    const t = await T.targetsByMonth([ids.a, ids.b], [NOV, DEC]);
    expect([t.get(NOV)!.get(ids.a), t.get(NOV)!.get(ids.b), t.get(DEC)!.get(ids.b)]).toEqual([0, 10000, 10000]);
  });
});
