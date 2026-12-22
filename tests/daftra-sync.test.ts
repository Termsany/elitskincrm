import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";
import { openTx, closeTx, dbMock } from "./helpers/rollback-db";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

/**
 * The invoice sync against PostgreSQL with Daftra replaced by a stub of `fetch` (no network; GET only, any address the
 * stub does not know fails the test). Synthetic documents, one transaction, rolled back.
 */
type Json = Record<string, unknown>;
const daftra = { list: [] as Json[], detail: new Map<number, Json | number>(), calls: [] as string[] };
const ok = (body: Json) => new Response(JSON.stringify({ result: "successful", ...body }), { status: 200 });
function fakeFetch(input: string | URL | Request, init?: RequestInit) {
  const url = String(input), path = url.replace(/^https:\/\/[^/]*\/api2\//, "");
  if ((init?.method ?? "GET") !== "GET") throw new Error(`the sync must only read Daftra: ${init?.method} ${url}`);
  daftra.calls.push(path);
  if (path.startsWith("invoices.json")) return Promise.resolve(ok({ data: daftra.list.map(Invoice => ({ Invoice })), pagination: { page_count: 1, total_results: daftra.list.length, next: null } }));
  const id = Number(path.match(/^invoices\/(\d+)\.json$/)?.[1]), d = daftra.detail.get(id);
  if (!id || d === undefined) throw new Error(`unexpected Daftra request: ${path}`);
  return Promise.resolve(typeof d === "number" ? new Response(JSON.stringify({ result: "failed", message: "not found" }), { status: d }) : ok({ data: d }));
}
const detailsRead = () => daftra.calls.map(c => Number(c.match(/^invoices\/(\d+)\.json$/)?.[1])).filter(Boolean).sort();
/** A sales invoice as Daftra's detail gives it: one line, 15% VAT. */
const invoice = (id: number, net: number, o: Json = {}): Json => ({ id, no: `S-${id}`, date: "2026-11-10", client_id: 98201, client_business_name: "ClinicOne", payment_status: 0,
  summary_total: net * 1.15, summary_paid: 0, summary_unpaid: net * 1.15, summary_refund: 0, InvoiceTax: { 1: { invoice_value: net * 0.15 } },
  InvoiceItem: [{ item: "PRODONE item", product_id: 9821, quantity: 1, unit_price: net, subtotal: net * 1.15, summary_tax1: net * 0.15 }], ...o });
const listed = (id: number, modified: string, o: Json = {}): Json => ({ id, type: "0", draft: "0", modified, date: "2026-11-10", ...o });

describe.skipIf(!TEST_DB.ok)(`Daftra invoice sync (stubbed Daftra, rolled back)${dbSkipNote}`, async () => {
  const D = await import("@/lib/daftra");
  const db = dbMock();
  const stored = async (id: number) => (await db.query("SELECT payment_status::int status, paid::float8 paid, unpaid::float8 unpaid, modified FROM daftra_invoices WHERE id=$1", [id])).rows[0];

  beforeAll(async () => { await openTx(); vi.stubGlobal("fetch", vi.fn(fakeFetch)); });
  afterEach(() => { daftra.list = []; daftra.detail.clear(); daftra.calls = []; });
  afterAll(async () => { vi.unstubAllGlobals(); await closeTx(); });

  it("an open invoice is read again though its `modified` did not move, so a payment made in Daftra reaches the CRM", async () => {
    await db.query(`INSERT INTO daftra_invoices(id,no,invoice_date,client_id,client_name,payment_status,net,tax,total,paid,unpaid,modified) VALUES
      (98200001,'S-1','2026-11-10',98201,'ClinicOne',0,1000,150,1150,0,1150,'m1'),
      (98200002,'S-2','2026-11-10',98201,'ClinicOne',1,2000,300,2300,300,2000,'m1'),
      (98200003,'S-3','2026-11-10',98201,'ClinicOne',2,3000,450,3450,3450,0,'m1'),
      (98200004,'S-4','2026-11-10',98201,'ClinicOne',0,4000,600,4600,0,4600,'m1')`);
    daftra.list = [98200001, 98200002, 98200003, 98200004].map(id => listed(id, "m1"));
    // paid in full, paid in full, (not read), and one whose detail Daftra refuses
    daftra.detail.set(98200001, { Invoice: invoice(98200001, 1000, { payment_status: 2, summary_paid: 1150, summary_unpaid: 0 }) });
    daftra.detail.set(98200002, { Invoice: invoice(98200002, 2000, { payment_status: 2, summary_paid: 2300, summary_unpaid: 0 }) });
    daftra.detail.set(98200004, 404);
    const r = await D.syncInvoices();
    expect(await stored(98200001)).toEqual({ status: 2, paid: 1150, unpaid: 0, modified: "m1" });
    expect(await stored(98200002)).toEqual({ status: 2, paid: 2300, unpaid: 0, modified: "m1" });
    // a settled invoice with the same `modified` costs no request; a refused detail keeps the stored copy and the sync goes on
    expect(detailsRead()).toEqual([98200001, 98200002, 98200004]);
    expect(await stored(98200004)).toEqual({ status: 0, paid: 0, unpaid: 4600, modified: "m1" });
    expect(r).toMatchObject({ count: 4, updated: 2, failed: 1 });
    // one pass: the list is read once
    expect(daftra.calls.filter(c => c.startsWith("invoices.json")).length).toBe(1);
  });

  it("once settled, the invoice is left alone on the next sync", async () => {
    daftra.list = [98200001, 98200002, 98200003].map(id => listed(id, "m1")).concat(listed(98200004, "m1"));
    daftra.detail.set(98200004, { Invoice: invoice(98200004, 4000) });
    await D.syncInvoices();
    expect(detailsRead()).toEqual([98200004]);
  });

  /** A return document (credit note / refund receipt) of PRODTWO as Daftra's detail gives it: negative figures, linked to its invoice. */
  const returnDoc = (id: number, orig: number | null, qty: number): Json => ({ id, no: `R-${id}`, date: "05/12/2026", client_id: 98201, client_business_name: "ClinicOne", subscription_id: orig,
    summary_total: -qty * 1150, InvoiceTax: { 1: { invoice_value: -qty * 150 } },
    InvoiceItem: [{ item: "PRODTWO item", product_id: 9822, quantity: -qty, unit_price: 1000, subtotal: -qty * 1150, summary_tax1: -qty * 150 }] });
  const returns = async () => (await db.query(`SELECT r.id::int id, r.doc_date::text date, r.orig_id::int orig, r.total::float8 total, r.modified,
      (SELECT json_agg(json_build_object('product', i.product_id::int, 'item', i.item, 'qty', i.quantity::float8, 'net', i.net::float8, 'tax', i.tax::float8) ORDER BY i.line) FROM daftra_return_items i WHERE i.return_id = r.id) lines
    FROM daftra_returns r WHERE r.id BETWEEN 98290000 AND 98299999 ORDER BY r.id`)).rows;

  it("return documents are stored with their lines from the same list; a failed detail is skipped and the invoices still sync", async () => {
    daftra.list = [98200001, 98200002, 98200003].map(id => listed(id, "m1")).concat(
      listed(98200004, "m2"),
      listed(98290001, "r1", { type: "6", date: "2026-12-05" }),   // credit note with lines
      listed(98290002, "r1", { type: "5", date: "2026-12-06" }),   // refund receipt whose detail Daftra refuses
      listed(98290003, "r1", { type: "6", draft: "1" }),           // a draft is not a return
      listed(98290004, "r1", { type: "3" }));                      // some other document type
    daftra.detail.set(98200004, { Invoice: invoice(98200004, 4000, { payment_status: 2, summary_paid: 2300, summary_unpaid: 0, summary_refund: 2300 }) });
    daftra.detail.set(98290001, { Invoice: returnDoc(98290001, 98200004, 2) });
    daftra.detail.set(98290002, 404);
    const r = await D.syncInvoices();
    expect(await returns()).toEqual([{ id: 98290001, date: "2026-12-05", orig: 98200004, total: 2300, modified: "r1",
      lines: [{ product: 9822, item: "PRODTWO item", qty: 2, net: 2000, tax: 300 }] }]);
    expect(r).toMatchObject({ count: 4, updated: 1, failed: 0, returnsFailed: 1 });
    expect((await stored(98200004)).modified).toBe("m2");
    expect(detailsRead()).toEqual([98200004, 98290001, 98290002]);
    expect(daftra.calls.filter(c => c.startsWith("invoices.json")).length).toBe(1);
    // a return is never stored as a sale
    expect((await db.query("SELECT count(*)::int n FROM daftra_invoices WHERE id >= 98290000 AND id <= 98299999")).rows[0].n).toBe(0);
    expect(D.syncMessage({ count: 4, failed: 0, pruneSkipped: null, returnsFailed: 1 })).toContain("مرتجع");
  });

  it("an unchanged return is not read again, the failed one is retried, and a return Daftra no longer lists is removed", async () => {
    daftra.list = [98200001, 98200002, 98200003, 98200004].map((id, i) => listed(id, i === 3 ? "m2" : "m1")).concat(
      listed(98290001, "r1", { type: "6", date: "2026-12-05" }), listed(98290002, "r1", { type: "5", date: "2026-12-06" }));
    daftra.detail.set(98290002, { Invoice: returnDoc(98290002, null, 1) });
    await D.syncInvoices();
    expect(detailsRead()).toEqual([98290002]);
    expect((await returns()).map(x => [x.id, x.orig, x.total])).toEqual([[98290001, 98200004, 2300], [98290002, null, 1150]]);
    daftra.list = daftra.list.filter(x => x.id !== 98290001);
    daftra.calls = [];
    await D.syncInvoices();
    expect((await returns()).map(x => x.id)).toEqual([98290002]);
    expect((await db.query("SELECT count(*)::int n FROM daftra_return_items WHERE return_id=98290001")).rows[0].n).toBe(0);
  });

  it("an empty listing removes neither invoices nor returns", async () => {
    daftra.list = [];
    await D.syncInvoices();
    expect((await returns()).map(x => x.id)).toEqual([98290002]);
    expect(await stored(98200001)).toBeTruthy();
  });
});
