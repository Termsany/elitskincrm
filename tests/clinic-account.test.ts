import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { analyzeAccount, repInvoices, scopedAccount, type AInv, type ALine, type RepLine } from "@/lib/clinic-account";
import { managerDenied } from "@/lib/manager-scope";

const inv = (id: number, date: string, net: number, o: Partial<AInv> = {}): AInv => ({ id, client_id: 1, no: String(id), date, due_days: 30, status: 2, net, total: net * 1.15, unpaid: 0, refund: 0, ...o });

describe("clinic account", () => {
  it("flags a monthly buyer that went silent", () => {
    const a = analyzeAccount([inv(1, "2026-06-01", 1000), inv(2, "2026-07-01", 1000), inv(3, "2026-08-01", 1000)], [], "2026-10-15");
    expect(a.orders.usual_gap).toBe(31); expect(a.orders.days_since).toBe(75); expect(a.status).toBe("stopped");
  });
  it("does not flag a quarterly buyer inside its rhythm", () => {
    const a = analyzeAccount([inv(1, "2026-01-10", 3000), inv(2, "2026-04-10", 3000), inv(3, "2026-07-10", 3000)], [], "2026-09-01");
    expect(a.status).not.toBe("stopped");
  });
  it("detects a 30% drop and ignores refunded invoices", () => {
    const a = analyzeAccount([inv(1, "2026-05-01", 10000), inv(2, "2026-06-01", 10000), inv(3, "2026-08-20", 5000), inv(4, "2026-09-10", 9000, { status: 3 }), inv(5, "2026-09-20", 1000)], [], "2026-10-01");
    expect(a.sales.prev90).toBe(20000); expect(a.sales.last90).toBe(6000); expect(a.status).toBe("declining");
  });
  it("reports products bought and the open balance with days late", () => {
    const lines: ALine[] = [{ invoice_id: 1, item: "AMI 200", quantity: 5, net: 4500 }, { invoice_id: 2, item: "ami 200 ", quantity: 3, net: 2700 }];
    const a = analyzeAccount([inv(1, "2026-08-01", 4500, { unpaid: 5175, status: 0 }), inv(2, "2026-09-25", 2700, { unpaid: 1000, status: 1 })], lines, "2026-10-10");
    expect(a.products[0]).toMatchObject({ item: "AMI 200", qty: 8, orders: 2, last: "2026-09-25" });
    expect(a.balance.unpaid).toBe(6175); expect(a.balance.overdue).toBe(5175); expect(a.balance.oldest).toBe(40);
  });
});

describe("sales manager scope", () => {
  it("blocks company accounts but allows sales work", () => {
    for (const p of ["/daftra-sales", "/api/admin/finance/ai/settings", "/api/admin/daftra/sync", "/expenses", "/api/admin/products/1", "/api/admin/dashboard/daftra"]) expect(managerDenied(p)).toBe(true);
    for (const p of ["/", "/admin", "/admin/reps", "/visits", "/plans", "/api/admin/reports/hub", "/api/admin/dashboard", "/sales", "/doctors/x", "/api/admin/rep/1"]) expect(managerDenied(p)).toBe(false);
    expect(managerDenied("/api/admin/users")).toBe(false); expect(managerDenied("/api/admin/users", "POST")).toBe(true); expect(managerDenied("/api/admin/users/1", "PATCH")).toBe(true);
    expect(managerDenied("/api/admin/users/1", "DELETE")).toBe(true); expect(managerDenied("/api/visits/1", "DELETE")).toBe(true);
    expect(managerDenied("/api/visits/1", "PATCH")).toBe(false); expect(managerDenied("/api/visits")).toBe(false);
    expect(managerDenied("/daftra-salesX")).toBe(false);
  });
  it("blocks clinic balances and a doctor's clinic account; sales are read-only", () => {
    for (const p of ["/api/clinics/account", "/api/clinics/account?id=1", "/api/clinics/balances", "/api/doctors/11111111-1111-4111-8111-111111111111/account"]) expect(managerDenied(p)).toBe(true);
    for (const p of ["/api/doctors/1", "/api/doctors/1/accounts", "/api/doctors/hub", "/api/sales", "/api/admin/sales/items", "/api/admin/sales/clinics-report", "/doctors/1"]) expect(managerDenied(p)).toBe(false);
    for (const p of ["/api/sales", "/api/admin/sales/items", "/api/admin/sales/pace-notify"]) { expect(managerDenied(p, "POST")).toBe(true); expect(managerDenied(p, "PUT")).toBe(true); }
  });
});

import { similarity } from "@/lib/collections";
describe("clinic name matching", () => {
  it("matches spelling variants between Daftra and CRM names", () => {
    expect(similarity("شركة برايت الطبي bright medical company", "Bright")).toBeGreaterThanOrEqual(0.5);
    expect(similarity("شركة رونق الطبي rawnaq medical company", "Bright")).toBeLessThan(0.5);
  });
});

describe("rep view of a clinic account", () => {
  const rl = (invoice_id: number, date: string, item: string, value: number, o: Partial<RepLine> = {}): RepLine => ({ invoice_id, client_id: 1, no: String(invoice_id), date, item, quantity: 1, value,
    due_days: 30, status: 2, inv_net: value, inv_total: value * 1.15, inv_unpaid: 0, inv_refund: 0, ...o });
  it("counts only the rep's own product lines for sales, products and balance", () => {
    const full = [inv(1, "2026-09-01", 5000, { unpaid: 2000, status: 1 }), inv(2, "2026-10-01", 3000)];
    const lines: ALine[] = [{ invoice_id: 1, item: "PRODUCT A", quantity: 2, net: 1000 }, { invoice_id: 1, item: "OTHER", quantity: 4, net: 4000 }, { invoice_id: 2, item: "OTHER", quantity: 3, net: 3000 }];
    // invoice 1: the rep's line is 1000 of 5000 net, so his part of the 2000 unpaid is 400
    const sales = repInvoices([rl(1, "2026-09-01", "PRODUCT A", 1000, { quantity: 2, status: 1, inv_net: 5000, inv_total: 5750, inv_unpaid: 2000 })]);
    const all = scopedAccount({ inv: full, lines }, "2026-10-15");
    const mine = scopedAccount({ inv: [], lines: [], sales }, "2026-10-15");
    expect(all.products.map(p => p.item)).toEqual(["OTHER", "PRODUCT A"]);
    expect(mine.products.map(p => p.item)).toEqual(["PRODUCT A"]);
    expect(mine.sales.last90).toBe(1000);
    expect(mine.orders.count).toBe(1);
    expect(all.balance.unpaid).toBe(2000);
    expect(mine.balance.unpaid).toBe(400);
    expect(mine.balance.overdue).toBe(400);
  });
  it("leaves out invoices with none of the rep's products and keeps his reorder rhythm", () => {
    const sales = repInvoices([rl(1, "2026-06-01", "A", 500), rl(2, "2026-07-01", "A", 500), rl(2, "2026-07-01", "A plus", 300), rl(3, "2026-08-01", "A", 500)]);
    expect(sales.inv.map(i => [i.id, i.net])).toEqual([[1, 500], [2, 800], [3, 500]]);
    const a = scopedAccount({ inv: [], lines: [], sales }, "2026-10-15");
    expect(a.orders.usual_gap).toBe(31); expect(a.status).toBe("stopped"); expect(a.balance.unpaid).toBe(0);
  });
  it("applies refunds before splitting the unpaid amount and never exceeds it", () => {
    const [i] = repInvoices([rl(1, "2026-09-01", "A", 450, { status: 1, inv_net: 1000, inv_total: 1150, inv_refund: 115, inv_unpaid: 500 })]).inv;
    expect(i.unpaid).toBe(250); // 450 of the 900 left after the 10% refund
    const [j] = repInvoices([rl(2, "2026-09-01", "A", 2000, { status: 1, inv_net: 1000, inv_unpaid: 500 })]).inv;
    expect(j.unpaid).toBe(500);
  });
});
