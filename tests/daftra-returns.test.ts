import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";
import { openTx, closeTx, dbMock, undone } from "./helpers/rollback-db";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

/**
 * daftra_sales_v with return documents (migration 108): a returned line comes off the product that was returned, an
 * invoice's refund is deducted once, and without stored return lines the figures are the refund share they always were.
 * Synthetic data, one transaction, rolled back.
 *
 * Invoice 98300001 (closed month): PRODONE 6 × 1,000 = 6,000 (RepA) + PRODTWO 4 × 1,000 = 4,000 (RepC), 15% VAT → 11,500.
 */
describe.skipIf(!TEST_DB.ok)(`sales view: a return reduces the returned product (rolled back)${dbSkipNote}`, () => {
  const db = dbMock();
  const ids = {} as Record<"a" | "b" | "c" | "p1" | "p2", string>;
  const INV = 98300001;
  type Line = { product: string; rep: string; value: number; quantity: number; month: string };
  const sales = async (invoice = INV): Promise<Line[]> => (await db.query(`SELECT p.name product, u.name rep, s.value::float8 value, s.quantity::float8 quantity, to_char(s.month,'YYYY-MM') AS month
    FROM daftra_sales_v s LEFT JOIN products p ON p.id=s.product_id LEFT JOIN users u ON u.id=s.rep_id WHERE s.invoice_id=$1 ORDER BY p.name`, [invoice])).rows;
  const by = (rows: Line[]) => Object.fromEntries(rows.map(r => [r.product, r.value]));
  const refund = (amount: number, invoice = INV) => db.query("UPDATE daftra_invoices SET refund=$2 WHERE id=$1", [invoice, amount]);
  /** A return document of `qty` units of one product at 1,000 + 15% VAT, linked to `orig` (null = not linked), with or without its lines. */
  async function returned(id: number, product: 1 | 2, qty: number, o: { orig?: number | null; lines?: boolean; date?: string } = {}) {
    await db.query("INSERT INTO daftra_returns(id,doc_date,client_id,client_name,orig_id,net,tax,total) VALUES($1,$2,98301,'ClinicOne',$3,$4,$5,$6)",
      [id, o.date ?? "2026-12-05", o.orig === undefined ? INV : o.orig, qty * 1000, qty * 150, qty * 1150]);
    if (o.lines !== false) await db.query("INSERT INTO daftra_return_items(return_id,line,product_id,item,quantity,net,tax) VALUES($1,1,$2,$3,$4,$5,$6)",
      [id, 9830 + product, product === 1 ? "PRODONE item" : "PRODTWO item", qty, qty * 1000, qty * 150]);
  }

  beforeAll(async () => {
    const c = await openTx();
    const q = (s: string, v: unknown[] = []) => c.query(s, v).then(r => r.rows[0]?.id as string);
    ids.a = await q("INSERT INTO users(name,email,password_hash,role) VALUES('RepA','rt-repa@test.local','x','sales_rep') RETURNING id");
    ids.b = await q("INSERT INTO users(name,email,password_hash,role) VALUES('RepB','rt-repb@test.local','x','sales_rep') RETURNING id");
    ids.c = await q("INSERT INTO users(name,email,password_hash,role) VALUES('RepC','rt-repc@test.local','x','sales_rep') RETURNING id");
    ids.p1 = await q("INSERT INTO products(name, rep_id) VALUES('PRODONE',$1) RETURNING id", [ids.a]);
    ids.p2 = await q("INSERT INTO products(name, rep_id) VALUES('PRODTWO',$1) RETURNING id", [ids.c]);
    await c.query("INSERT INTO daftra_item_products(item_key, product_id) VALUES('prodone item',$1),('prodtwo item',$2)", [ids.p1, ids.p2]);
    await c.query(`INSERT INTO daftra_invoices(id,no,invoice_date,client_id,client_name,payment_status,net,tax,total,refund) VALUES
      (98300001,'RT-1','2026-11-10',98301,'ClinicOne',1,10000,1500,11500,4600),
      (98300002,'RT-2','2026-11-20',98301,'ClinicOne',1,10000,1500,11500,0)`);
    for (const inv of [98300001, 98300002]) await c.query(`INSERT INTO daftra_invoice_items(invoice_id,line,product_id,item,quantity,unit_price,net,tax) VALUES
      ($1,1,9831,'PRODONE item',6,1000,6000,900),($1,2,9832,'PRODTWO item',4,1000,4000,600)`, [inv]);
  });
  afterAll(closeTx);

  it("no return stored (before the first sync, or its detail failed): the refund share off every line, as before", async () => {
    expect(await sales()).toEqual([
      { product: "PRODONE", rep: "RepA", value: 3600, quantity: 3.6, month: "2026-11" },
      { product: "PRODTWO", rep: "RepC", value: 2400, quantity: 2.4, month: "2026-11" }]);
    // a return document stored without lines changes nothing either
    await undone(async () => { await returned(98310001, 2, 4, { lines: false }); expect(by(await sales())).toEqual({ PRODONE: 3600, PRODTWO: 2400 }); });
  });

  it("PRODTWO returned in full: PRODONE keeps its 6,000 and PRODTWO shows nothing — in the invoice's month", async () => {
    await undone(async () => {
      await returned(98310001, 2, 4);
      expect(await sales()).toEqual([{ product: "PRODONE", rep: "RepA", value: 6000, quantity: 6, month: "2026-11" }]);
    });
  });

  it("part of a line returned: only that product goes down, by the units returned", async () => {
    await undone(async () => {
      await refund(1150); await returned(98310001, 2, 1);
      expect(await sales()).toEqual([
        { product: "PRODONE", rep: "RepA", value: 6000, quantity: 6, month: "2026-11" },
        { product: "PRODTWO", rep: "RepC", value: 3000, quantity: 3, month: "2026-11" }]);
    });
  });

  it("two returns, one of them without its detail: the stored one comes off its product, the rest of the refund by share — the refund is deducted once", async () => {
    await undone(async () => {
      // refund 4,600 = two returns of 2 × PRODTWO; only the first has lines
      await returned(98310001, 2, 2); await returned(98310002, 2, 2, { lines: false });
      // lines take 2,300 of the refund; the other 2,300 comes off the 9,200 left, a quarter of every line
      expect(by(await sales())).toEqual({ PRODONE: 4500, PRODTWO: 1500 });
      expect((await sales()).reduce((s, r) => s + r.value, 0)).toBe(6000); // 10,000 less the 4,000 returned, as before
    });
  });

  it("a customer with one return lacking its detail keeps the line deduction of his other returns", async () => {
    await undone(async () => {
      await refund(2300, 98300002);
      await returned(98310001, 2, 4, { lines: false });        // invoice 1: detail missing → refund share
      await returned(98310003, 1, 2, { orig: 98300002 });      // invoice 2: two PRODONE returned, with lines
      expect(by(await sales())).toEqual({ PRODONE: 3600, PRODTWO: 2400 });
      expect(by(await sales(98300002))).toEqual({ PRODONE: 4000, PRODTWO: 4000 });
    });
  });

  it("never more than the refund: return lines that exceed it (the same return listed twice) are ignored for that invoice", async () => {
    await undone(async () => {
      await refund(2300); await returned(98310001, 2, 2); await returned(98310002, 2, 2);
      expect(by(await sales())).toEqual({ PRODONE: 4800, PRODTWO: 3200 }); // the refund share (20%), once
    });
  });

  it("a return Daftra does not link to an invoice, or linked to an invoice without a refund, deducts nothing", async () => {
    await undone(async () => {
      await returned(98310001, 2, 4, { orig: null }); await returned(98310002, 1, 1, { orig: 98300002 });
      expect(by(await sales())).toEqual({ PRODONE: 3600, PRODTWO: 2400 });
      expect(by(await sales(98300002))).toEqual({ PRODONE: 6000, PRODTWO: 4000 });
    });
  });

  it("a return line of a product the invoice does not carry falls back to the refund share", async () => {
    await undone(async () => {
      await db.query("INSERT INTO daftra_returns(id,doc_date,orig_id,net,tax,total) VALUES(98310001,'2026-12-05',$1,4000,600,4600)", [INV]);
      await db.query("INSERT INTO daftra_return_items(return_id,line,product_id,item,quantity,net,tax) VALUES(98310001,1,9839,'PRODNINE item',4,4000,600)");
      expect(by(await sales())).toEqual({ PRODONE: 3600, PRODTWO: 2400 });
    });
  });

  it("a fully refunded or cancelled invoice still shows nothing", async () => {
    await undone(async () => { await refund(11500); await returned(98310001, 2, 4); expect(await sales()).toEqual([]); });
    await undone(async () => { await db.query("UPDATE daftra_invoices SET payment_status=3 WHERE id=$1", [INV]); await returned(98310001, 2, 4); expect(await sales()).toEqual([]); });
  });

  it("a closed month keeps its frozen rep: the product has moved to RepB, the November line stays RepA's at 6,000", async () => {
    await undone(async () => {
      await db.query("SELECT daftra_freeze_sales_attrib('2026-12-01')");
      await db.query("UPDATE products SET rep_id=$2 WHERE id=$1", [ids.p1, ids.b]);
      await returned(98310001, 2, 4);
      expect(await sales()).toEqual([{ product: "PRODONE", rep: "RepA", value: 6000, quantity: 6, month: "2026-11" }]);
      // freezing again after the return leaves the frozen line as it is
      await db.query("SELECT daftra_freeze_sales_attrib('2026-12-01')");
      expect(await sales()).toEqual([{ product: "PRODONE", rep: "RepA", value: 6000, quantity: 6, month: "2026-11" }]);
    });
  });

  it("the view keeps its columns, in order", async () => {
    const cols = (await db.query("SELECT string_agg(column_name::text, ',' ORDER BY ordinal_position) c FROM information_schema.columns WHERE table_name='daftra_sales_v'")).rows[0].c;
    expect(cols).toBe("id,rep_id,clinic_id,product_id,month,quantity,unit_price,value,status,kind,direction,source_sale_id,reason,review_note,submitted_at,reviewed_at,reviewer_id,invoice_id,invoice_no,invoice_date,client_id,client_name,item");
  });
});
