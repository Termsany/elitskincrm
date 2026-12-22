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
});
