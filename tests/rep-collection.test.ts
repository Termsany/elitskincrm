import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { bucketOf, needsPromise } from "@/lib/rep-collection-core";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

describe("collection aging buckets", () => {
  it("ages from the due date and keeps an invoice with no due date apart", () => {
    expect([-5, 0, 1, 30, 31, 60, 61, 90, 91, 120, 121].map(bucketOf)).toEqual(["current", "current", "d30", "d30", "d60", "d60", "d90", "d90", "d120", "d120", "over"]);
    expect([needsPromise("promised"), needsPromise("partial"), needsPromise("paid"), needsPromise("no_answer")]).toEqual([true, true, false, false]);
  });
});

describe.skipIf(!TEST_DB.ok)("a rep's collection follow-up (PostgreSQL)", () => {
  let c: Awaited<ReturnType<typeof openTx>>; const id: Record<string, string> = {}; const TODAY = "2031-06-15";
  const rep = () => ({ id: id.rep, role: "sales_rep" }), other = () => ({ id: id.other, role: "sales_rep" });
  beforeAll(async () => {
    c = await openTx();
    const user = async (n: string, role: string) => (await c.query("INSERT INTO users(name,email,password_hash,role,active) VALUES($1,$2,'x',$3,true) RETURNING id", [n, `${n.toLowerCase().replace(/ /g, "-")}@test.local`, role])).rows[0].id as string;
    id.rep = await user("COL Rep", "sales_rep"); id.other = await user("COL Other", "sales_rep"); id.owner = await user("COL Owner", "admin");
    await c.query("INSERT INTO products(name, rep_id, active) VALUES('COLPRODUCT',$1,true)", [id.rep]);
    await c.query("INSERT INTO products(name, rep_id, active) VALUES('COLSECOND',$1,true)", [id.other]);
    const inv = async (n: number, client: number, date: string, due: number, lines: [string, number][], unpaidShare = 1) => {
      const net = lines.reduce((s, l) => s + l[1], 0), total = net * 1.15;
      await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,payment_status,net,tax,total,paid,unpaid,refund,modified) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0,'')",
        [998000 + n, `COL${n}`, date, due, client, `COL Clinic ${client}`, unpaidShare < 1 ? 1 : 0, net, total - net, total, total * (1 - unpaidShare), total * unpaidShare]);
      for (const [k, l] of lines.entries()) await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,unit_price,net,tax) VALUES($1,$2,$3,1,$4,$4,$5)", [998000 + n, k + 1, `${l[0]} 50ml`, l[1], l[1] * 0.15]);
    };
    await inv(1, 908001, "2031-01-01", 30, [["COLPRODUCT", 1000]]);                       // due 31 Jan → 135 days late
    await inv(2, 908001, "2031-05-20", 10, [["COLPRODUCT", 600], ["COLSECOND", 400]]);    // due 30 May → 16 days late; the rep's part is 60%
    await inv(3, 908001, "2031-06-10", 30, [["COLPRODUCT", 200]]);                       // not due
    await inv(4, 908002, "2031-06-01", 0, [["COLPRODUCT", 500]], 0.5);                // no terms: due on its date, half paid
  });
  afterAll(async () => { await closeTx(); });

  it("shows the rep his own part of each open invoice in its aging bucket", async () => {
    const { repCollection } = await import("@/lib/rep-collection");
    const d = await repCollection(id.rep, TODAY);
    const a = d.clients.find(x => x.client_id === "908001")!, b = d.clients.find(x => x.client_id === "908002")!;
    expect(a.buckets).toMatchObject({ over: 1150, d30: 690, current: 230 });
    expect(a).toMatchObject({ unpaid: 2070, overdue: 1840, oldest_late: 135 });
    expect(b.buckets.d30).toBe(288); expect(b.overdue).toBe(288);
    expect(d.clients[0].client_id).toBe("908001");
    // the other rep sees only his 40% of the shared invoice
    const o = await repCollection(id.other, TODAY);
    expect(o.clients.map(x => [x.client_id, x.unpaid])).toEqual([["908001", 460]]);
  });

  it("records a promise with its date and amount, and flags it when the date passes with the balance open", async () => {
    const { addFollowup, repCollection } = await import("@/lib/rep-collection");
    const ok = { client_id: "908001", result: "promised", promise_date: "2031-06-20", amount: 1000 };
    await expect(addFollowup({ id: id.owner, role: "admin" }, ok, TODAY)).rejects.toMatchObject({ status: 403 });
    await expect(addFollowup(rep(), { ...ok, promise_date: "2031-06-01" }, TODAY)).rejects.toThrow("الماضي");
    await expect(addFollowup(rep(), { ...ok, amount: 0 }, TODAY)).rejects.toMatchObject({ status: 400 });
    await expect(addFollowup(rep(), { ...ok, amount: 5000 }, TODAY)).rejects.toThrow("أكبر من المستحق");
    await expect(addFollowup(rep(), { ...ok, result: "contacted", note: "" }, TODAY)).rejects.toMatchObject({ status: 400 });
    // a customer the rep has no open invoice with
    await expect(addFollowup(other(), { ...ok, client_id: "908002", amount: 100 }, TODAY)).rejects.toMatchObject({ status: 404 });
    await addFollowup(rep(), ok, TODAY);
    const now = (await repCollection(id.rep, TODAY)).clients.find(x => x.client_id === "908001")!;
    expect(now.promise).toMatchObject({ date: "2031-06-20", amount: 1000, broken: false });
    const later = await repCollection(id.rep, "2031-06-25");
    expect(later.clients.find(x => x.client_id === "908001")!.promise!.broken).toBe(true); expect(later.broken).toBe(1);
    await addFollowup(rep(), { client_id: "908001", result: "no_answer" }, TODAY);
    expect(Number((await c.query("SELECT count(*) n FROM audit_logs WHERE entity='collection_followup' AND actor_id=$1", [id.rep])).rows[0].n)).toBe(2);
  });
});
