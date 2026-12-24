import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

/** The sales manager reviews before the owner approves; a rep objects to an element, the manager recommends, the owner decides. */
describe.skipIf(!TEST_DB.ok)("«بطاقة الأداء»: review and objection (PostgreSQL)", () => {
  let c: Awaited<ReturnType<typeof openTx>>; const id: Record<string, string> = {};
  const MONTH = "2031-01", TODAY = "2031-03-10";
  const owner = () => ({ id: id.owner, role: "admin" }), manager = () => ({ id: id.manager, role: "admin", manager: true });
  const rep = () => ({ id: id.rep, role: "sales_rep" }), other = () => ({ id: id.other, role: "sales_rep" });
  beforeAll(async () => {
    c = await openTx();
    const user = async (name: string, role: string) => (await c.query("INSERT INTO users(name,email,password_hash,role,active) VALUES($1,$2,'x',$3,true) RETURNING id", [name, `${name.replace(/ /g, "-").toLowerCase()}@test.local`, role])).rows[0].id as string;
    id.owner = await user("RV Owner", "admin"); id.manager = await user("RV Manager", "admin"); id.rep = await user("RV Rep", "sales_rep"); id.other = await user("RV Other", "sales_rep");
    id.product = (await c.query("INSERT INTO products(name, rep_id, active) VALUES('RVPRODUCT',$1,true) RETURNING id", [id.rep])).rows[0].id;
    // a complete card for January: a sales target, working days, and an invoice that fell due in the month
    const T = await import("@/lib/targets");
    await T.setAnnual(owner(), { year: 2031, product_id: id.product, basis: "amount", value: 12000 }, TODAY);
    await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,payment_status,net,tax,total,paid,unpaid,refund,modified) VALUES(995001,'RV1','2031-01-05',10,905001,'RV Clinic',1,1000,150,1150,1150,0,0,'')");
    await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,unit_price,net,tax) VALUES(995001,1,'RVPRODUCT 50ml',1,1000,1000,150)");
  });
  afterAll(async () => { await closeTx(); });

  it("the owner approves after the manager's review, or says explicitly that he approves without it", async () => {
    const S = await import("@/lib/scorecard"), R = await import("@/lib/scorecard-review");
    const draft = (await S.scorecards(MONTH, TODAY, id.rep)).cards[0];
    expect(draft.complete).toBe(true); expect(draft.review).toBeNull();
    await expect(S.approveCard(owner(), id.rep, MONTH, TODAY)).rejects.toMatchObject({ status: 409 });
    // only the sales manager reviews, and only a finished month
    await expect(R.reviewCard(owner(), id.rep, MONTH, "راجعتها", TODAY)).rejects.toMatchObject({ status: 403 });
    await expect(R.reviewCard(rep(), id.rep, MONTH, "راجعتها", TODAY)).rejects.toMatchObject({ status: 403 });
    await expect(R.reviewCard(manager(), id.rep, "2031-03", "", TODAY)).rejects.toThrow("لم ينتهِ");
    await R.reviewCard(manager(), id.rep, MONTH, "الأرقام مطابقة لدفترة", TODAY);
    expect((await S.scorecards(MONTH, TODAY, id.rep)).cards[0].review).toMatchObject({ by: "RV Manager", note: "الأرقام مطابقة لدفترة" });
    await S.approveCard(owner(), id.rep, MONTH, TODAY);
    await expect(R.reviewCard(manager(), id.rep, MONTH, "بعد الاعتماد", TODAY)).rejects.toMatchObject({ status: 409 });
    const details = async (who: string) => { const d = (await c.query("SELECT details FROM audit_logs WHERE entity='scorecard' AND action='approve' AND entity_id=$1 ORDER BY created_at DESC LIMIT 1", [who])).rows[0].details; return typeof d === "string" ? JSON.parse(d) : d; };
    const log = await details(id.rep);
    expect(log).toMatchObject({ reviewed_by: "RV Manager", without_review: false });
    // another rep's card, not reviewed: refused, then approved by the owner's explicit choice and recorded as such
    await c.query("UPDATE products SET rep_id=$1 WHERE id=$2", [id.other, id.product]);
    const feb = "2031-02";
    await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,payment_status,net,tax,total,paid,unpaid,refund,modified) VALUES(995002,'RV2','2031-02-05',10,905001,'RV Clinic',1,1000,150,1150,1150,0,0,'')");
    await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,unit_price,net,tax) VALUES(995002,1,'RVPRODUCT 50ml',1,1000,1000,150)");
    const card = (await S.scorecards(feb, TODAY, id.other)).cards[0];
    if (card.complete) {
      await expect(S.approveCard(owner(), id.other, feb, TODAY)).rejects.toMatchObject({ status: 409 });
      await S.approveCard(owner(), id.other, feb, TODAY, { withoutReview: true });
      expect(await details(id.other)).toMatchObject({ without_review: true });
    }
    await c.query("UPDATE products SET rep_id=$1 WHERE id=$2", [id.rep, id.product]);
  });

  it("a rep objects to his own card with a reason and a reference; one open objection per element", async () => {
    const R = await import("@/lib/scorecard-review");
    const ok = { month: MONTH, element: "sales", details: "فاتورة عيادتي لم تُحسب ضمن مبيعاتي", reference: "INV-1042" };
    await expect(R.objectCard(owner(), ok, TODAY)).rejects.toMatchObject({ status: 403 });
    await expect(R.objectCard(rep(), { ...ok, details: "قصير" }, TODAY)).rejects.toMatchObject({ status: 400 });
    await expect(R.objectCard(rep(), { ...ok, reference: "" }, TODAY)).rejects.toMatchObject({ status: 400 });
    await expect(R.objectCard(rep(), { ...ok, element: "salary" }, TODAY)).rejects.toMatchObject({ status: 400 });
    await expect(R.objectCard(rep(), { ...ok, month: "2030-12" }, TODAY)).rejects.toThrow("الشهرين السابقين");
    id.objection = (await R.objectCard(rep(), ok, TODAY)).id;
    await expect(R.objectCard(rep(), ok, TODAY)).rejects.toMatchObject({ status: 409 });
    await R.objectCard(rep(), { ...ok, element: "visits", details: "زيارتان مسجلتان لم تُحسبا", reference: "زيارة 12 يناير" }, TODAY);
    // a rep reads only his own
    expect((await R.objections(MONTH, id.rep)).length).toBe(2);
    expect((await R.objections(MONTH, id.other)).length).toBe(0);
    expect((await R.objections(MONTH)).filter(o => o.rep_id === id.rep).length).toBe(2);
  });

  it("the manager recommends with a reason, the owner decides, and accepting reopens the approved card", async () => {
    const S = await import("@/lib/scorecard"), R = await import("@/lib/scorecard-review");
    expect((await S.scorecards(MONTH, TODAY, id.rep)).cards[0].approved).not.toBeNull();
    await expect(R.recommend(rep(), id.objection, "accept", "أوافق المندوب")).rejects.toMatchObject({ status: 403 });
    await expect(R.recommend(manager(), id.objection, "accept", "؟")).rejects.toMatchObject({ status: 400 });
    await R.recommend(manager(), id.objection, "accept", "الفاتورة موجودة وغير مربوطة بالعيادة");
    // the decision is the owner's
    await expect(R.decide(manager(), id.objection, "accept", "أوافق على التوصية")).rejects.toMatchObject({ status: 403 });
    await expect(R.decide(owner(), id.objection, "accept", "")).rejects.toMatchObject({ status: 400 });
    expect(await R.decide(owner(), id.objection, "accept", "تُربط الفاتورة ثم يُعاد الحساب")).toMatchObject({ reopened: true });
    await expect(R.decide(owner(), id.objection, "reject", "قرار ثانٍ")).rejects.toMatchObject({ status: 404 });
    expect((await S.scorecards(MONTH, TODAY, id.rep)).cards[0].approved).toBeNull();
    const o = (await R.objections(MONTH, id.rep)).find(x => x.id === id.objection)!;
    expect(o).toMatchObject({ status: "accepted", recommendation: "accept", manager_by: "RV Manager", decided_by: "RV Owner" });
    // the other objection is still open: the card cannot be approved again until it is decided
    await expect(S.approveCard(owner(), id.rep, MONTH, TODAY)).rejects.toThrow("اعتراض مفتوح");
    const open = (await R.objections(MONTH, id.rep)).find(x => x.status === "open")!;
    expect(await R.decide(owner(), open.id, "reject", "الزيارتان مؤجلتان وليستا منفذتين")).toMatchObject({ reopened: false });
    await S.approveCard(owner(), id.rep, MONTH, TODAY);
  });
});
