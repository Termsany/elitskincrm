import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { amounts, checkProbs, DEFAULT_PROBS, estimate, excluded } from "@/lib/opportunity-core";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

describe("«فرص البيع»: the rules", () => {
  it("10 units at 550 with 4 invoiced are 2,200 actual and 3,300 open (AC-12)", () => {
    expect(amounts({ stage: "confirmed", quantity: 10, unit_price: 550 }, 4)).toMatchObject({ stage: "partial", invoiced_value: 2200, open_qty: 6, open_value: 3300, over: false });
  });
  it("the invoiced stages follow from the matches; a lost one is worth nothing; over-matching is flagged, never negative", () => {
    expect(amounts({ stage: "negotiate", quantity: 10, unit_price: 100 }, 0).stage).toBe("negotiate");
    expect(amounts({ stage: "confirmed", quantity: 10, unit_price: 100 }, 10)).toMatchObject({ stage: "done", open_value: 0 });
    expect(amounts({ stage: "lost", quantity: 10, unit_price: 100 }, 0)).toMatchObject({ stage: "lost", open_value: 0 });
    expect(amounts({ stage: "confirmed", quantity: 10, unit_price: 100 }, 12)).toMatchObject({ stage: "done", open_qty: 0, invoiced_value: 1000, over: true });
  });
  it("a late opportunity stays out of the estimate until its date is set again", () => {
    expect(excluded({ stage: "quote", expected_date: "2026-12-10" }, "2026-12", "2026-12-15")).toBe("overdue");
    expect(excluded({ stage: "quote", expected_date: "2026-12-20" }, "2026-12", "2026-12-15")).toBeNull();
    expect(excluded({ stage: "quote", expected_date: "2027-01-05" }, "2026-12", "2026-12-15")).toBe("other_month");
    expect(excluded({ stage: "done", expected_date: "2026-12-20" }, "2026-12", "2026-12-15")).toBe("done");
  });
  it("the estimate adds each open value once, times its stage's chance; what is left of a partly invoiced order is «مؤكد»", () => {
    const e = estimate(1000, [
      { stage: "quote", open_value: 1000, expected_date: "2026-12-20" },       // 20 / 30 / 45 %
      { stage: "partial", open_value: 3300, expected_date: "2026-12-28" },     // 70 / 80 / 90 %
      { stage: "negotiate", open_value: 9999, expected_date: "2026-12-01" },   // late: out
      { stage: "lost", open_value: 0, expected_date: "2026-12-20" },
    ], DEFAULT_PROBS, "2026-12", "2026-12-15");
    expect(e).toEqual({ actual: 1000, open: 4300, counted: 2, low: 1000 + 200 + 2310, base: 1000 + 300 + 2640, high: 1000 + 450 + 2970 });
  });
  it("chances are 0–100 with low ≤ base ≤ high", () => {
    expect(checkProbs(DEFAULT_PROBS)).toEqual(DEFAULT_PROBS);
    expect(checkProbs({ ...DEFAULT_PROBS, quote: { low: 50, base: 30, high: 45 } })).toContain("عرض سعر");
    expect(checkProbs({})).toEqual(expect.any(String));
  });
});

describe.skipIf(!TEST_DB.ok)("«فرص البيع» against PostgreSQL", () => {
  let c: Awaited<ReturnType<typeof openTx>>; const id: Record<string, string> = {};
  const TODAY = "2026-12-10";
  const rep = () => ({ id: id.rep, role: "sales_rep", product_ids: [id.product] });
  const other = () => ({ id: id.other, role: "sales_rep", product_ids: [id.product2] });
  const owner = () => ({ id: id.owner, role: "admin", product_ids: [] as string[] });
  const manager = () => ({ id: id.owner, role: "admin", manager: true, product_ids: [] as string[] });
  const body = () => ({ clinic_id: id.clinic, product_id: id.product, quantity: 10, unit_price: 550, expected_date: "2026-12-20", next_step: "إرسال عرض السعر" });
  beforeAll(async () => {
    c = await openTx();
    const user = async (k: string, role: string) => { id[k] = (await c.query("INSERT INTO users(name,email,password_hash,role,active) VALUES($1,$2,'x',$3,true) RETURNING id", [`Opp ${k}`, `opp-${k}@test.local`, role])).rows[0].id; };
    await user("owner", "admin"); await user("rep", "sales_rep"); await user("other", "sales_rep");
    id.product = (await c.query("INSERT INTO products(name, rep_id, active) VALUES('OPPPRODUCT',$1,true) RETURNING id", [id.rep])).rows[0].id;
    id.product2 = (await c.query("INSERT INTO products(name, rep_id, active) VALUES('OPPOTHER',$1,true) RETURNING id", [id.other])).rows[0].id;
    id.clinic = (await c.query("INSERT INTO clinics(name, daftra_client_id) VALUES('Opp Clinic', 910001) RETURNING id")).rows[0].id;
    // a Daftra invoice of 4 units and one of 20 for the same clinic and product
    for (const [n, qty] of [[1, 4], [2, 20]] as const) {
      await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,payment_status,net,tax,total,paid,unpaid,refund,modified) VALUES($1,$2,'2026-12-05',30,910001,'Opp Clinic',0,$3,0,$3,0,$3,0,'')", [980000 + n, `O${n}`, qty * 550]);
      await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,unit_price,net,tax) VALUES($1,1,'OPPPRODUCT 30ml',$2,550,$3,0)", [980000 + n, qty, qty * 550]);
    }
  });
  afterAll(async () => { await closeTx(); });

  it("a rep creates on his own product only, and sees only his own opportunities", async () => {
    const { createOpp, listOpps } = await import("@/lib/opportunities");
    id.opp = await createOpp(rep(), body(), TODAY);
    await expect(createOpp(rep(), { ...body(), product_id: id.product2 }, TODAY)).rejects.toMatchObject({ status: 403 });
    await expect(createOpp(rep(), { ...body(), quantity: 0 }, TODAY)).rejects.toThrow("الكمية");
    await expect(createOpp(rep(), { ...body(), expected_date: "2026-12-01" }, TODAY)).rejects.toThrow("الموعد");
    await expect(createOpp(rep(), { ...body(), next_step: "" }, TODAY)).rejects.toThrow("الخطوة");
    expect((await listOpps(rep(), TODAY)).map(o => o.id)).toEqual([id.opp]);
    expect(await listOpps(other(), TODAY)).toEqual([]);
    expect((await listOpps(manager(), TODAY)).some(o => o.id === id.opp)).toBe(true);
  });
  it("confirming needs an order reference, losing a reason, and another rep cannot touch it", async () => {
    const { setStage, listOpps } = await import("@/lib/opportunities");
    await expect(setStage(other(), id.opp, { stage: "quote" })).rejects.toMatchObject({ status: 403 });
    await expect(setStage(rep(), id.opp, { stage: "confirmed" })).rejects.toThrow("مرجع");
    await expect(setStage(rep(), id.opp, { stage: "lost" })).rejects.toThrow("سبب");
    await setStage(rep(), id.opp, { stage: "confirmed", order_ref: "PO-77" });
    expect((await listOpps(rep(), TODAY))[0]).toMatchObject({ stage: "confirmed", order_ref: "PO-77", open_value: 5500 });
  });
  it("only the owner or the sales manager match an invoice line; a line is never given out twice nor an opportunity overfilled", async () => {
    const { createOpp, matchLine, oppDetail, setStage, unmatchLine } = await import("@/lib/opportunities");
    await expect(matchLine(rep(), id.opp, { invoice_id: "980001", line: 1, quantity: 4 })).rejects.toMatchObject({ status: 403 });
    const cand = (await oppDetail(manager(), id.opp, TODAY)).candidates;
    expect(cand.map(x => [x.invoice_no, x.quantity, x.free])).toEqual(expect.arrayContaining([["O1", 4, 4], ["O2", 20, 20]]));
    expect((await oppDetail(rep(), id.opp, TODAY)).candidates).toEqual([]);
    await expect(matchLine(manager(), id.opp, { invoice_id: "980001", line: 1, quantity: 5 })).rejects.toThrow("المتاح");
    await matchLine(manager(), id.opp, { invoice_id: "980001", line: 1, quantity: 4 });
    expect((await oppDetail(owner(), id.opp, TODAY)).opp).toMatchObject({ stage: "partial", invoiced_value: 2200, open_qty: 6, open_value: 3300 });
    // the 4 units are used up: a second opportunity cannot take them again
    const second = await createOpp(owner(), { ...body(), rep_id: id.rep }, TODAY);
    await expect(matchLine(owner(), second, { invoice_id: "980001", line: 1, quantity: 1 })).rejects.toThrow("المتاح");
    // and the first cannot be filled past its 10 units from the invoice of 20
    await expect(matchLine(owner(), id.opp, { invoice_id: "980002", line: 1, quantity: 7 })).rejects.toThrow("المتبقي");
    await expect(setStage(rep(), id.opp, { stage: "lost", reason: "ألغى الطلب" })).rejects.toThrow("فواتير");
    await matchLine(owner(), id.opp, { invoice_id: "980002", line: 1, quantity: 6 });
    expect((await oppDetail(owner(), id.opp, TODAY)).opp).toMatchObject({ stage: "done", open_value: 0, invoiced_value: 5500 });
    await expect(unmatchLine(owner(), id.opp, { invoice_id: "980002", line: 1, reason: "" })).rejects.toThrow("سبب");
    await unmatchLine(owner(), id.opp, { invoice_id: "980002", line: 1, reason: "فاتورة عيادة أخرى" });
    expect((await oppDetail(owner(), id.opp, TODAY)).opp.stage).toBe("partial");
  });
  it("a date change keeps the old date and the reason", async () => {
    const { oppDetail, setDate } = await import("@/lib/opportunities");
    await expect(setDate(rep(), id.opp, { expected_date: "2027-01-10" }, TODAY)).rejects.toThrow("سبب");
    await setDate(rep(), id.opp, { expected_date: "2027-01-10", reason: "العيادة أجّلت الشحنة" }, TODAY);
    const d = await oppDetail(rep(), id.opp, TODAY);
    expect(d.opp.expected_date).toBe("2027-01-10");
    expect(d.events.find(e => e.kind === "date")!.detail).toMatchObject({ from: "2026-12-20", to: "2027-01-10", reason: "العيادة أجّلت الشحنة" });
    expect(d.events.map(e => e.kind)).toEqual(expect.arrayContaining(["create", "stage", "match", "unmatch", "date"]));
  });
  it("only the owner changes the chances, and every change is a new version", async () => {
    const { loadProbs, saveProbs } = await import("@/lib/opportunities");
    await expect(saveProbs(manager(), DEFAULT_PROBS)).rejects.toMatchObject({ status: 403 });
    await expect(saveProbs(rep(), DEFAULT_PROBS)).rejects.toMatchObject({ status: 403 });
    const before = Number((await c.query("SELECT count(*) n FROM opportunity_probabilities")).rows[0].n);
    await saveProbs(owner(), { ...DEFAULT_PROBS, quote: { low: 25, base: 40, high: 55 } });
    expect((await loadProbs()).quote.base).toBe(40);
    expect(Number((await c.query("SELECT count(*) n FROM opportunity_probabilities")).rows[0].n)).toBe(before + 1);
  });
});
