import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { mapInvoice, isoDate, pruneBlocked, paginationProblem, syncMessage } from "@/lib/daftra";

describe("Daftra invoice mapping", () => {
  const inv = { id: "182", no: "00008D", date: "2026-09-15", due_after: "90", client_id: "17", client_business_name: "مستشفى المواساة", client_city: "dammam", payment_status: "1",
    currency_code: "SAR", summary_total: "27427.5", summary_paid: "10000", summary_unpaid: "17427.5", summary_refund: 0, modified: "2026-09-15 16:11:54",
    InvoiceTax: { 1: { invoice_value: 3577.5 } }, InvoiceCustomField: [{ label: "branch", value: "Dammam" }],
    InvoiceItem: [{ item: "DIVES AMI 200", unit_price: "900", quantity: "50", product_id: "15", subtotal: 27427.5, summary_tax1: 3577.5, calculated_discount: 21150 }] };
  it("recognises revenue net of VAT and keeps payment figures", () => {
    const { row, lines } = mapInvoice(inv);
    expect(row).toMatchObject({ id: 182, net: 23850, tax: 3577.5, total: 27427.5, paid: 10000, unpaid: 17427.5, branch: "dammam", due_days: 90, party_name: "مستشفى المواساة" });
    expect(lines).toEqual([{ line: 1, product_id: 15, item: "DIVES AMI 200", quantity: 50, unit_price: 900, discount: 21150, net: 23850, tax: 3577.5 }]);
  });
  it("keeps the printed note as text, without the bank details block", () => {
    expect(mapInvoice({ ...inv, html_notes: '<p>العميل: عيادات رام</p><table class="bank-table"><tr><td>AL RAJHI BANK</td></tr></table>' }).row.note).toBe("العميل: عيادات رام");
    expect(mapInvoice(inv).row.note).toBe("");
  });
  it("falls back to the contact name and tolerates missing taxes/items", () => {
    const { row, lines } = mapInvoice({ id: "1", date: "2026-01-02", client_first_name: "ayob", summary_total: "100" });
    expect(row.party_name).toBe("ayob"); expect(row.net).toBe(100); expect(lines).toEqual([]);
  });
  it("normalises Daftra date formats", () => { expect(isoDate("15/09/2026")).toBe("2026-09-15"); expect(isoDate("2026-09-15 10:00")).toBe("2026-09-15"); expect(isoDate("5/1/2026")).toBe("2026-01-05"); expect(isoDate("")).toBe(""); });
});

describe("Daftra sync safety", () => {
  it("never prunes on an empty listing", () => {
    expect(pruneBlocked(0, 3)).toBe("empty");
    expect(pruneBlocked(0, 0)).toBeNull();
  });
  it("blocks the prune when the listing shrinks well below what is stored", () => {
    expect(pruneBlocked(80, 100)).toBe("shrunk");
    expect(pruneBlocked(95, 100)).toBeNull();
    expect(pruneBlocked(90, 100)).toBeNull();
    expect(pruneBlocked(10, 40)).toBeNull();   // small mirrors may genuinely lose a few invoices
    expect(pruneBlocked(120, 100)).toBeNull();
  });
  it("rejects listings whose pagination doesn't add up", () => {
    const ok = { complete: true, pages: 3, raw: 250, reportedPages: 3, reportedRows: 250 };
    expect(paginationProblem(ok)).toBeNull();
    expect(paginationProblem({ ...ok, reportedPages: null, reportedRows: null })).toBeNull();
    expect(paginationProblem({ ...ok, complete: false })).toMatch(/did not end/);
    expect(paginationProblem({ ...ok, pages: 2, raw: 200 })).toMatch(/2 of 3 pages/);
    expect(paginationProblem({ ...ok, raw: 240 })).toBeNull();
    expect(paginationProblem({ ...ok, raw: 200 })).toMatch(/200 of 250 rows/);
  });
  it("records failed invoices and a skipped prune in the sync message", () => {
    expect(syncMessage({ count: 10, failed: 0, pruneSkipped: null })).toBe("تمت المزامنة — 10 فاتورة بيع");
    const m = syncMessage({ count: 10, failed: 2, pruneSkipped: { listed: 0, stored: 60 } });
    expect(m).toContain("تعذّر جلب 2 فاتورة"); expect(m).toContain("لم تُحذف");
  });
});
