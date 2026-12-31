import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { matchEnd, noteText, type Party } from "@/lib/distributor-core";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

/** A distributor's invoice is a sale to the clinic its note names (migration 129). */
const BANK = `<br>\r\n<table class="bank-table">\r\n<tbody>\r\n<tr>\r\n<td class="bank-value-col">ELITE SKIN</td>\r\n<td class="bank-label-col">إسم الحساب</td>\r\n</tr>\r\n<tr><td>AL RAJHI BANK</td><td>البنك</td></tr></tbody></table>`;
const P: Party[] = [
  { key: "k1", kind: "client", id: "1", names: ["عيادات رام", "Ram Clinics"] },
  { key: "k2", kind: "client", id: "2", names: ["شركة الحسن والجمال", "HOSN Dammam", "HOSN Dhahran"] },
  { key: "k3", kind: "client", id: "3", names: ["مجمع شام الطبي", "Cham"] },
  { key: "k4", kind: "client", id: "4", names: ["بسمات الشرقية", "Eastern Smile"] },
  { key: "c9", kind: "clinic", id: "9", names: ["عيادة شام الجديدة"] },
];
const who = (note: string) => { const m = matchEnd(note, P); return m.state === "matched" ? m.party.key : m.state === "ambiguous" ? `? ${m.parties.map(p => p.key).join(",")}` : null; };

describe("the invoice note", () => {
  it("is the printed note without the bank details and the tags", () => {
    expect(noteText(BANK)).toBe("");
    expect(noteText(`<p>العميل: عيادات رام</p>${BANK}`)).toBe("العميل: عيادات رام");
    expect(noteText("سطر أول<br>سطر&nbsp;ثانٍ &amp; ثالث")).toBe("سطر أول\nسطر ثانٍ & ثالث");
    expect(noteText(null)).toBe("");
  });
  it("names a customer by the labelled line, in Arabic or English, whatever else the note says", () => {
    expect(who("العميل: عيادات رام")).toBe("k1");
    expect(who("تسليم الخميس\nالعيادة - رام\nشكرًا")).toBe("k1");
    expect(who("Client: Ram clinics")).toBe("k1");
    expect(who("client: eastern smile")).toBe("k4");
  });
  it("finds the customer in a free note too, and part of a long name is enough when only one customer has it", () => {
    expect(who("بضاعة عيادات رام شهر يناير")).toBe("k1");
    expect(who("العميل: الحسن")).toBe("k2");
  });
  it("the longer name wins, and a real tie is left to a person", () => {
    expect(who("العميل: شام الجديدة")).toBe("c9");
    expect(who("العميل: شام")).toBe("k3");
    expect(matchEnd("رام، بسمات الشرقية", P).state).toBe("ambiguous");
    expect(matchEnd("Ram clinics / Cham", P).state).toBe("ambiguous");
  });
  it("two customers that differ only by city are told apart by the city in the note", () => {
    const B: Party[] = [{ key: "k7", kind: "client", id: "7", names: ["عيادة النخبة الدمام"] }, { key: "k8", kind: "client", id: "8", names: ["عيادة النخبة الخبر"] }];
    const m = matchEnd("العميل: عيادة النخبة الخبر", B);
    expect(m.state === "matched" && m.party.key).toBe("k8");
    expect(matchEnd("العميل: النخبة", B).state).toBe("ambiguous");
  });
  it("an empty note, the bank block alone or an unknown name names nobody", () => {
    expect(who("")).toBeNull();
    expect(who(noteText(BANK))).toBeNull();
    expect(who("العميل: عيادة غير موجودة")).toBeNull();
  });
});

describe.skipIf(!TEST_DB.ok)("distributor invoices against PostgreSQL", () => {
  let c: Awaited<ReturnType<typeof openTx>>;
  const DIST = 990001, RAM = 990002, id: Record<string, string> = {};
  const invoice = async (invId: number, client: number, name: string, note = "", unpaid = 1000) => {
    await c.query(`INSERT INTO daftra_invoices(id,no,invoice_date,client_id,client_name,net,total,unpaid,payment_status,note,modified) VALUES($1,$2,'2026-12-20',$3,$4,1000,1000,$6,0,$5,'x')`, [invId, `T${invId}`, client, name, note, unpaid]);
    await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,unit_price,net) VALUES($1,1,$2,2,500,1000)", [invId, id.item]);
  };
  const credited = async (invId: number) => (await c.query("SELECT client_id::text client_id, client_name, clinic_id::text clinic_id, value::float8 v, rep_id::text rep_id FROM daftra_sales_v WHERE invoice_id=$1", [invId])).rows[0];

  beforeAll(async () => {
    c = await openTx();
    id.rep = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Dist Rep','dist-rep@test.local','x','sales_rep') RETURNING id")).rows[0].id;
    id.item = "ZZDIST PRODUCT";
    await c.query("INSERT INTO products(name, rep_id) VALUES($1,$2)", [id.item, id.rep]);
    id.clinic = (await c.query("INSERT INTO clinics(name, daftra_client_id) VALUES('عيادات رام التجريبية',$1) RETURNING id", [RAM])).rows[0].id;
    await c.query("INSERT INTO daftra_distributors(client_id) VALUES($1)", [DIST]);
    await invoice(9900010, RAM, "عيادات رام التجريبية");                                  // the clinic's own old invoice
    await invoice(9900011, DIST, "موزّع تجريبي", "العميل: عيادات رام التجريبية");          // through the distributor, named
    await invoice(9900012, DIST, "موزّع تجريبي", "");                                     // through the distributor, no note
  });
  afterAll(async () => { await closeTx(); });

  it("credits a named distributor invoice to the clinic, and leaves the rep, the product and the value as they were", async () => {
    const { linkEnds } = await import("@/lib/distributor");
    const before = await credited(9900011);
    expect(before).toMatchObject({ client_id: String(DIST), clinic_id: null, v: 1000, rep_id: id.rep });
    expect(await linkEnds()).toMatchObject({ linked: 1 });
    expect(await credited(9900011)).toMatchObject({ client_id: String(RAM), client_name: "عيادات رام التجريبية", clinic_id: id.clinic, v: 1000, rep_id: id.rep });
    expect(await credited(9900012)).toMatchObject({ client_id: String(DIST), clinic_id: null });
    const total = (await c.query("SELECT sum(value)::float8 v FROM daftra_sales_v WHERE invoice_id = ANY($1::bigint[])", [[9900010, 9900011, 9900012]])).rows[0].v;
    expect(total).toBe(3000);
  });
  it("lists the invoice nobody is named on, and the owner's choice holds against the note", async () => {
    const { distributorInvoices, setEnd, linkEnds } = await import("@/lib/distributor");
    const d = await distributorInvoices(3650);
    expect(d.unknown).toBeGreaterThanOrEqual(1);
    expect(d.invoices.find(i => i.id === "9900012")).toMatchObject({ end_key: null, source: null });
    expect(d.invoices.find(i => i.id === "9900011")).toMatchObject({ end_key: `k${RAM}`, source: "auto" });
    expect(d.parties.some(p => p.key === `k${DIST}`)).toBe(false);
    expect(await setEnd("9900012", `k${RAM}`, id.rep)).toBeNull();
    await linkEnds();
    expect(await credited(9900012)).toMatchObject({ client_id: String(RAM), clinic_id: id.clinic });
    expect(await setEnd("9900010", `k${RAM}`, id.rep)).toBe("هذه ليست فاتورة موزّع");
    // the note changes: the automatic link follows it, the manual one stays
    await c.query("UPDATE daftra_invoices SET note='' WHERE id=9900011");
    expect(await linkEnds(9900011)).toMatchObject({ cleared: 1 });
    expect(await credited(9900011)).toMatchObject({ client_id: String(DIST) });
    expect(await credited(9900012)).toMatchObject({ client_id: String(RAM) });
  });
  it("counts as the clinic's order, never as money the clinic owes", async () => {
    const { load } = await import("@/lib/clinic-account");
    const l = await load([RAM]);
    expect(l.inv.map(i => [i.id, i.unpaid]).sort()).toEqual([[9900010, 1000], [9900012, 0]]);
  });
});
