import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { stockState } from "@/lib/stock-core";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

describe("«المخزون»: the states", () => {
  it("cover = balance ÷ (units of 30 days ÷ 30); under 14 days is low", () => {
    expect(stockState({ balance: 20, sold30: 60, sold90: 100, low: null })).toEqual({ state: "low", cover: 10 });
    expect(stockState({ balance: 60, sold30: 30, sold90: 90, low: null })).toEqual({ state: "ok", cover: 60 });
  });
  it("Daftra's own limit marks low even with a long cover; no cover is invented without sales in 30 days", () => {
    expect(stockState({ balance: 5, sold30: 1, sold90: 3, low: 10 })).toEqual({ state: "low", cover: 150 });
    expect(stockState({ balance: 40, sold30: 0, sold90: 6, low: null })).toEqual({ state: "ok", cover: null });
  });
  it("nothing left is «نفد» only if it sold lately; stock that does not sell is «راكد»; no figure from Daftra is unknown, not zero", () => {
    expect(stockState({ balance: 0, sold30: 0, sold90: 4, low: null })).toEqual({ state: "out", cover: 0 });
    expect(stockState({ balance: 0, sold30: 0, sold90: 0, low: null }).state).toBe("none");
    expect(stockState({ balance: 12, sold30: 0, sold90: 0, low: null }).state).toBe("idle");
    expect(stockState({ balance: null, sold30: 9, sold90: 9, low: null })).toEqual({ state: "unknown", cover: null });
  });
});

describe.skipIf(!TEST_DB.ok)("«المخزون» against PostgreSQL", () => {
  let c: Awaited<ReturnType<typeof openTx>>; const id: Record<string, string> = {};
  const TODAY = "2027-05-20";
  beforeAll(async () => {
    c = await openTx();
    for (const k of ["rep", "other"]) id[k] = (await c.query("INSERT INTO users(name,email,password_hash,role,active) VALUES($1,$2,'x','sales_rep',true) RETURNING id", [`St ${k}`, `st-${k}@test.local`])).rows[0].id;
    id.product = (await c.query("INSERT INTO products(name, rep_id, active) VALUES('STOCKPROD',$1,true) RETURNING id", [id.rep])).rows[0].id;
    await c.query("INSERT INTO clinics(name, daftra_client_id) VALUES('St Clinic', 930001)");
    await c.query("INSERT INTO daftra_products(id,name,code,list_price,active,stock_balance,track_stock,low_stock) VALUES(970001,'STOCKPROD 30ml','S1',100,true,20,true,NULL),(970002,'Never Sold','S2',50,true,7,true,NULL),(970003,'No Figure','S3',50,true,NULL,NULL,NULL)");
    await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,payment_status,net,tax,total,paid,unpaid,refund,modified) VALUES(985001,'S1','2027-05-10',30,930001,'St Clinic',0,6000,0,6000,0,6000,0,'')");
    await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,product_id,item,quantity,unit_price,net,tax) VALUES(985001,1,970001,'STOCKPROD 30ml',60,100,6000,0)");
  });
  afterAll(async () => { await closeTx(); });

  it("Daftra's balance beside the units invoiced; the item belongs to the product its lines count as", async () => {
    const { stock } = await import("@/lib/stock");
    const s = await stock({ role: "admin", product_ids: [] }, TODAY);
    const row = (n: string) => s.rows.find(r => r.id === n)!;
    expect(row("970001")).toMatchObject({ product_id: id.product, balance: 20, sold30: 60, sold90: 60, state: "low", cover: 10 });
    expect(row("970002")).toMatchObject({ product_id: null, balance: 7, state: "idle" });
    expect(row("970003")).toMatchObject({ balance: null, state: "unknown" });
    expect(s.known).toBe(true);
    expect(JSON.stringify(s)).not.toMatch(/price|cost|value/);
  });
  it("a rep sees the items of his own products only", async () => {
    const { stock } = await import("@/lib/stock");
    expect((await stock({ role: "sales_rep", product_ids: [id.product] }, TODAY)).rows.map(r => r.id)).toEqual(["970001"]);
    expect((await stock({ role: "sales_rep", product_ids: [] }, TODAY)).rows).toEqual([]);
  });
});
