import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { addWorkHours, allowed, floorOf, hoursAr, HOURS, minProblem, timing, workHours, type Viewer } from "@/lib/orders-core";
import type { SessionUser } from "@/lib/session";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());
/** A Riyadh wall-clock moment. */
const at = (s: string) => Date.parse(`${s}:00+03:00`);

describe("order rules", () => {
  it("counts working hours only: Sunday to Thursday, 9 to 17", () => {
    expect(workHours(at("2026-12-31T15:00"), at("2027-01-03T10:00"))).toBe(3); // Thursday 15→17, then Sunday 9→10
    expect(workHours(at("2027-01-01T10:00"), at("2027-01-02T16:00"))).toBe(0); // Friday and Saturday
    expect(workHours(at("2027-01-03T20:00"), at("2027-01-03T10:00"))).toBe(0);
    expect(addWorkHours(at("2026-12-31T15:00"), 3)).toBe(at("2027-01-03T10:00"));
    expect(addWorkHours(at("2027-01-01T12:00"), 8)).toBe(at("2027-01-03T17:00"));
  });
  it("a step is late past its hours, and a shortage gives delivery the supplier's days", () => {
    const o = { stage: "manager" as const, since: at("2027-01-03T09:00"), short: false };
    expect(timing(o, HOURS, at("2027-01-03T12:00")).late).toBe(0);
    expect(timing(o, HOURS, at("2027-01-03T16:00")).late).toBe(3);
    const d = { stage: "deliver" as const, since: at("2027-01-03T09:00") }, now = at("2027-01-06T09:00"); // 24 working hours later
    expect(timing({ ...d, short: false }, HOURS, now).late).toBe(8);
    expect(timing({ ...d, short: true }, HOURS, now).late).toBe(0);
  });
  it("the lowest price is Daftra's, the list price when Daftra has none, and never one above the list price", () => {
    expect([floorOf(1000, 900), floorOf(500, null), floorOf(500, 0), floorOf(30, 300)]).toEqual([900, 500, 500, 30]);
    expect([floorOf(100, 90, 10, 9), floorOf(100, 90, 10, 10)]).toEqual([100, 90]);
    expect([minProblem(1000, 900), minProblem(500, null), minProblem(30, 300)]).toEqual([null, "none", "above"]);
  });
  it("only the owner passes the approval step; the manager cannot, and a printer only prints", () => {
    const v = (kind: Viewer["kind"], printer = false): Viewer => ({ id: "me", kind, printer }), o = (stage: "manager" | "approval" | "print" | "deliver", rep_id = "x") => ({ stage, rep_id });
    expect(allowed(v("manager"), o("manager"))).toContain("approve");
    expect(allowed(v("manager"), o("approval"))).toEqual([]);
    expect(allowed(v("rep"), o("manager", "me"))).toEqual(["cancel"]);
    expect(allowed(v("rep"), o("approval", "me"))).toEqual([]);
    expect(allowed(v("rep", true), o("print"))).toEqual(["print"]);
    expect(allowed(v("rep"), o("deliver"))).toEqual([]);
    expect(allowed(v("rep"), o("deliver", "me"))).toEqual(["deliver"]);
    expect(allowed(v("owner"), o("approval"))).toContain("approve");
  });
  it("says hours the way people do", () => {
    expect([0.4, 1.2, 2, 5, 8, 19, 24].map(hoursAr)).toEqual(["أقل من ساعة", "ساعة عمل", "ساعتي عمل", "5 ساعات عمل", "يوم عمل", "يومي عمل و3 س", "3 أيام عمل"]);
  });
});

describe.skipIf(!TEST_DB.ok)(`orders against PostgreSQL${dbSkipNote}`, () => {
  let c: pg.PoolClient; const U = {} as Record<"owner" | "manager" | "rep" | "other" | "printer", SessionUser>;
  let lib: typeof import("@/lib/orders");
  const line = (price: number, quantity = 2, product_id = 960001) => ({ product_id, quantity, price });
  const make = async (price: number, extra: Record<string, unknown> = {}) => (await lib.createOrder(U.rep, { client: "d:960500", lines: [line(price)], client_key: randomUUID(), ...extra })).id;
  const seen = async (u: SessionUser, id: string) => (await lib.ordersFor(u)).orders.find(o => o.id === id)!;
  const bell = async (u: SessionUser, id: string) => Number((await c.query("SELECT count(*) n FROM task_notifications WHERE user_id=$1 AND entity_id=$2 AND is_read=false", [u.id, id])).rows[0].n);

  beforeAll(async () => {
    c = await openTx(); lib = await import("@/lib/orders");
    await c.query("UPDATE users SET active=false WHERE role IN ('admin','sales_manager')");
    for (const [k, role] of [["owner", "admin"], ["manager", "sales_manager"], ["rep", "sales_rep"], ["other", "sales_rep"], ["printer", "sales_rep"]] as const) {
      const id = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,'x',$3::user_role) RETURNING id", [`O ${k}`, `t-order-${k}@test.local`, role])).rows[0].id;
      U[k] = { id, name: `O ${k}`, email: "", role: k === "manager" ? "admin" : role, manager: k === "manager" || undefined, product_ids: [], product_name: null, job_title: "" };
    }
    await c.query("INSERT INTO products(name) VALUES('ZZORDER')");
    await c.query("INSERT INTO daftra_products(id,name,list_price,min_price,stock_balance) VALUES(960001,'ZZORDER kit',1000,900,5),(960002,'ZZOTHER thing',100,NULL,0),(960003,'ZZORDER vial',30,300,50)");
    await c.query("INSERT INTO daftra_clients(id,name,city) VALUES(960500,'ZZ Clinic','الخبر'),(960501,'ZZ Never invoiced','الدمام')");
    await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,client_id,client_name,payment_status,total) VALUES(960900,'1','2026-12-01',960500,'ZZ Clinic',2,9000),(960901,'2','2026-12-20',960500,'ZZ Clinic',2,8700)");
    await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,product_id,item,quantity,unit_price,net) VALUES(960900,1,960001,'ZZORDER kit',10,900,9000),(960901,1,960001,'ZZORDER kit',10,870,8700)");
  });
  afterAll(closeTx);

  it("goes rep → manager → approval → print → delivery, each step by its own person", async () => {
    const id = await make(1000);
    expect(await bell(U.manager, id)).toBe(1); expect(await bell(U.owner, id)).toBe(0);
    await expect(lib.moveOrder(U.rep, id, { action: "approve" })).rejects.toThrow("ليست لك");
    await lib.moveOrder(U.manager, id, { action: "approve", stage: "manager" });
    expect(await bell(U.manager, id)).toBe(0); expect(await bell(U.owner, id)).toBe(1);
    await expect(lib.moveOrder(U.manager, id, { action: "approve", stage: "approval" })).rejects.toThrow("ليست لك");
    await lib.moveOrder(U.owner, id, { action: "approve", stage: "approval" });
    await lib.saveSettings(U.owner, { hours: HOURS, printers: [U.printer.id] });
    await expect(lib.moveOrder(U.printer, id, { action: "print", stage: "print" })).rejects.toThrow("رقم الفاتورة");
    await lib.moveOrder(U.printer, id, { action: "print", stage: "print", invoice_no: "00AB", bill_to: "distributor" });
    await expect(lib.moveOrder(U.other, id, { action: "deliver", stage: "deliver", received_by: "أحمد" })).rejects.toThrow("ليست لك");
    await lib.moveOrder(U.rep, id, { action: "deliver", stage: "deliver", received_by: "أحمد" });
    const o = await seen(U.other, id); // another rep follows every step too
    expect([o.stage, o.invoice_no, o.bill_to, o.received_by, o.events.length]).toEqual(["done", "00AB", "distributor", "أحمد", 5]);
    await lib.saveSettings(U.owner, { hours: HOURS, printers: [] });
  });
  it("a price under the lowest needs a reason, is marked, and passes only with the owner", async () => {
    await expect(make(800)).rejects.toThrow("اكتب السبب");
    const id = await make(800, { reason: "عقد سنوي" });
    expect((await seen(U.manager, id)).low).toBe(true);
    expect((await seen(U.manager, await make(900))).low).toBe(false);
    // the lowest price of that day stays on the order when Daftra changes later
    await c.query("UPDATE daftra_products SET min_price=700 WHERE id=960001");
    expect((await seen(U.owner, id)).low).toBe(true);
    await c.query("UPDATE daftra_products SET min_price=900 WHERE id=960001");
  });
  it("the stock reaches the owner only", async () => {
    const id = await make(1000, { lines: [line(1000, 9)] });
    await lib.moveOrder(U.manager, id, { action: "approve" }); await lib.moveOrder(U.owner, id, { action: "approve" });
    const mine = await seen(U.owner, id); expect([mine.short, mine.lines[0].stock]).toEqual([true, 5]);
    expect((await lib.ordersFor(U.owner)).need?.some(n => n.name === "ZZORDER kit")).toBe(true);
    for (const u of [U.rep, U.manager, U.other]) expect(JSON.stringify(await lib.ordersFor(u))).not.toMatch(/"stock"|"short"|"need"/);
    const set = await lib.settings();
    for (const u of [U.rep, U.manager]) expect(JSON.stringify(await lib.priceItems(lib.viewerOf(u, set), true))).not.toContain('"stock"');
    expect((await lib.priceItems(lib.viewerOf(U.owner, set))).find(i => i.id === 960001)?.stock).toBe(5);
  });
  it("returned → edited → back to the manager, and an old screen cannot move it twice", async () => {
    const id = await make(1000);
    await expect(lib.moveOrder(U.manager, id, { action: "return", stage: "manager" })).rejects.toThrow("اكتب السبب");
    await lib.moveOrder(U.manager, id, { action: "return", stage: "manager", note: "راجع الكمية" });
    await expect(lib.moveOrder(U.manager, id, { action: "approve", stage: "manager" })).rejects.toThrow("تغيّر الأوردر");
    await expect(lib.moveOrder(U.other, id, { action: "resubmit", lines: [line(1000)] })).rejects.toThrow("ليست لك");
    await lib.moveOrder(U.rep, id, { action: "resubmit", stage: "returned", lines: [line(1000, 4)] });
    const o = await seen(U.rep, id); expect([o.stage, o.lines[0].quantity, o.total, o.note]).toEqual(["manager", 4, 4000, ""]);
  });
  it("undo puts the step, its clock and the bell back; only the one who moved it may", async () => {
    const id = await make(1000); await c.query("UPDATE sale_orders SET stage_since='2026-12-01T12:00Z' WHERE id=$1", [id]);
    await lib.moveOrder(U.manager, id, { action: "approve" });
    await expect(lib.moveOrder(U.owner, id, { action: "undo" })).rejects.toThrow("وقت التراجع");
    await lib.moveOrder(U.manager, id, { action: "undo" });
    const o = await seen(U.manager, id); expect([o.stage, o.since.slice(0, 10), o.undo]).toEqual(["manager", "2026-12-01", false]);
    expect(await bell(U.owner, id)).toBe(0);
  });
  it("the same press sent twice is one order", async () => {
    const b = { client: "d:960500", lines: [line(1000)], client_key: randomUUID() };
    const a = await lib.createOrder(U.rep, b), z = await lib.createOrder(U.rep, b);
    expect([z.id, z.duplicate]).toEqual([a.id, true]);
  });
  it("customers come from Daftra, invoiced or not; a new one waits until Daftra has him, then takes his record", async () => {
    const keys = async () => (await lib.orderClients()).filter(x => x.name.startsWith("ZZ")).map(x => x.key);
    expect(await keys()).toEqual(expect.arrayContaining(["d:960500", "d:960501"]));
    const n = await lib.addClient(U.rep, { name: "ZZ New clinic", city: "القطيف" });
    expect((await lib.addClient(U.other, { name: "zz new clinic", city: "" })).key).toBe(n.key);
    const id = (await lib.createOrder(U.rep, { client: n.key, lines: [line(1000)] })).id;
    expect((await seen(U.rep, id)).is_new).toBe(true);
    await c.query("INSERT INTO daftra_clients(id,name) VALUES(960502,'ZZ New Clinic')"); await lib.linkOrderClients();
    expect((await seen(U.rep, id)).is_new).toBe(false);
    expect(await keys()).not.toContain(n.key);
  });
  it("offers the customer's own last price", async () => {
    expect(await lib.lastPrices("d:960500")).toEqual([{ product_id: 960001, price: 870, at: "2026-12-20" }]);
    expect(await lib.lastPrices("d:960501")).toEqual([]);
  });
  it("the reps see items of the company's products; the owner may hide or show any", async () => {
    const ids = async () => (await lib.priceItems(lib.viewerOf(U.rep, await lib.settings()))).map(i => i.id);
    expect(await ids()).toContain(960001); expect(await ids()).not.toContain(960002);
    await lib.saveSettings(U.owner, { item: 960002, shown: true }); await lib.saveSettings(U.owner, { item: 960001, shown: false });
    expect(await ids()).toContain(960002); expect(await ids()).not.toContain(960001);
    await expect(make(1000)).rejects.toThrow("قائمة الأسعار");
    await lib.saveSettings(U.owner, { item: 960001, shown: true });
  });
  it("the lowest price holds from its quantity up", async () => {
    await lib.saveSettings(U.owner, { item: 960001, min_qty: 25 });
    await expect(make(900, { lines: [line(900, 24)] })).rejects.toThrow("اكتب السبب");
    expect((await seen(U.owner, await make(900, { lines: [line(900, 25)] }))).low).toBe(false);
    await lib.saveSettings(U.owner, { item: 960001, min_qty: 1 });
  });
  it("refuses bad lines", () => {
    for (const bad of [[], "x", [line(0)], [line(10, 0)], [line(10, 1.5)], [line(1, 1), line(1, 1)], [{ product_id: "x", quantity: 1, price: 1 }]]) expect(() => lib.readLines(bad)).toThrow();
  });
});
