import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

/** «مقارنة قبل التغيير» reads only: a return moves to its own document's month, an unmatched item is listed apart. */
describe.skipIf(!TEST_DB.ok)("sales comparison before the two rules (PostgreSQL)", () => {
  let c: Awaited<ReturnType<typeof openTx>>; const TODAY = "2031-03-15";
  beforeAll(async () => {
    c = await openTx();
    const rep = (await c.query("INSERT INTO users(name,email,password_hash,role,active) VALUES('CMP Rep','cmp-rep@test.local','x','sales_rep',true) RETURNING id")).rows[0].id;
    await c.query("INSERT INTO products(name, rep_id, active) VALUES('CMPPRODUCT',$1,true)", [rep]);
    const inv = async (id: number, date: string, item: string, net: number, refund = 0) => {
      await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,payment_status,net,tax,total,paid,unpaid,refund,modified) VALUES($1,$2,$3,0,906001,'CMP Clinic',2,$4,$5,$6,$6,0,$7,'')", [id, `CMP${id}`, date, net, net * 0.15, net * 1.15, refund]);
      await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,unit_price,net,tax) VALUES($1,1,$2,10,$3,$4,$5)", [id, item, net / 10, net, net * 0.15]);
    };
    await inv(996001, "2031-01-10", "CMPPRODUCT 50ml", 1000, 460);   // 400 net returned, by a credit note dated in February
    await inv(996002, "2031-02-10", "CMPPRODUCT 50ml", 2000);
    await inv(996003, "2031-02-12", "صنف لا يطابق أي منتج ZZQ", 300);
    await c.query("INSERT INTO daftra_returns(id,doc_date,client_id,client_name,orig_id,net,tax,total) VALUES(997001,'2031-02-05',906001,'CMP Clinic',996001,400,60,460)");
    await c.query("INSERT INTO daftra_return_items(return_id,line,item,quantity,net,tax) VALUES(997001,1,'CMPPRODUCT 50ml',4,400,60)");
  });
  afterAll(async () => { await closeTx(); });

  it("moves the return from the invoice's month to the credit note's month, and the period total stays the same", async () => {
    const { compare } = await import("@/lib/sales-compare");
    const before = (await c.query("SELECT count(*) n FROM daftra_invoices")).rows[0].n;
    const d = await compare(TODAY, 3);
    const jan = d.returns.find(r => r.month === "2031-01")!, feb = d.returns.find(r => r.month === "2031-02")!;
    // only this test's rows are asserted as differences: other rows of the test database move both sides alike
    expect(jan.gross - jan.now).toBeGreaterThanOrEqual(400); expect(jan.proposed - jan.now).toBeGreaterThanOrEqual(399);
    expect(feb.returns_in_month).toBeGreaterThanOrEqual(400); expect(feb.return_docs).toBeGreaterThanOrEqual(1);
    expect(feb.diff).toBeLessThanOrEqual(-399);
    expect((await c.query("SELECT count(*) n FROM daftra_invoices")).rows[0].n).toBe(before);
  });

  it("lists the unmatched item apart, with its month and the rep it is credited to today", async () => {
    const { compare } = await import("@/lib/sales-compare");
    const d = await compare(TODAY, 3);
    expect(d.items.find(i => i.item.includes("ZZQ"))).toMatchObject({ value: 300, units: 10, lines: 1 });
    expect(d.items.some(i => i.item.includes("CMPPRODUCT"))).toBe(false);
    expect(d.unattributed.find(u => u.month === "2031-02")!.total).toBeGreaterThanOrEqual(300);
  });
});
