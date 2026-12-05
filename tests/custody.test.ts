import { describe, expect, it } from "vitest";
import pg from "pg";
import { cashBalance, custodyBlocker, custodyState, productBalance } from "@/lib/custody";
import { checkCustodyFunds } from "@/lib/expenses";
import { managerDenied } from "@/lib/manager-scope";
import { kindDef, notificationHref } from "@/lib/notifications/registry";

const cash0 = { ...cashBalance({ issued: 0, returned: 0, spent: 0, pending: 0 }), since: null, entries: 0 };

describe("custody balance rules", () => {
  it("cash: balance = issued − returned − approved custody expenses; pending only lowers what is available", () => {
    expect(cashBalance({ issued: 1000, returned: 100, spent: 200.5, pending: 50 })).toMatchObject({ balance: 699.5, available: 649.5 });
  });
  it("products: issued − returned + adjustment − visit usage, negative when the rep used more than he got", () => {
    const l = { product_id: "p", product_name: "P", issued: 10, returned: 2, adjusted: -1, used: 3 };
    expect(productBalance(l).balance).toBe(4);
    expect(productBalance({ ...l, used: 12 }).balance).toBe(-5);
  });
  it("an open custody blocks the rep reset; a settled one does not", () => {
    const line = productBalance({ product_id: "p", product_name: "P", issued: 5, returned: 5, adjusted: 0, used: 0 });
    expect(custodyBlocker({ cash: cash0, products: [line], openAssets: 0 })).toBeNull();
    expect(custodyBlocker({ cash: { ...cash0, ...cashBalance({ issued: 100, returned: 0, spent: 0, pending: 0 }) }, products: [], openAssets: 0 })).toMatch("رصيد نقدي");
    expect(custodyBlocker({ cash: { ...cash0, pending: 20 }, products: [], openAssets: 0 })).toMatch("رصيد نقدي");
    // a zero balance that depends on visit usage would change once the visits are wiped
    expect(custodyBlocker({ cash: cash0, products: [productBalance({ ...line, returned: 2, used: 3 })], openAssets: 0 })).toMatch("عينات");
    expect(custodyBlocker({ cash: cash0, products: [], openAssets: 2 })).toMatch("2 من الأصول");
  });
  it("the sales manager is kept out of every custody path, and the rep's notice opens «عهدتي» title-only", () => {
    for (const p of ["/custody", "/admin/custody", "/api/custody", "/api/custody/ack", "/api/custody/files/x", "/api/admin/custody"]) expect(managerDenied(p), p).toBe(true);
    expect(kindDef("custody_issued").push).toBe("title");
    expect(notificationHref({ kind: "custody_issued" }, "sales_rep")).toBe("/custody");
  });
});

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM custody_moves LIMIT 0").then(() => true, () => false) : false;

describe.skipIf(!reachable)("custody balances against PostgreSQL (rolled back)", () => {
  it("counts custody-paid expenses, visit samples after the first issue, adjustments, settlements and open assets", async () => {
    const c = await db!.connect();
    try {
      await c.query("BEGIN");
      const product = (await c.query("INSERT INTO products(name) VALUES('custody-test-product') RETURNING id")).rows[0].id as string;
      const product2 = (await c.query("INSERT INTO products(name) VALUES('custody-test-product-2') RETURNING id")).rows[0].id as string;
      const rep = (await c.query("INSERT INTO users(name,email,password_hash,role,assigned_product_id) VALUES('Custody Test','custody-test@test.local','x','sales_rep',$1) RETURNING id", [product])).rows[0].id as string;
      const owner = (await c.query("SELECT id FROM users WHERE role='admin' LIMIT 1")).rows[0].id as string;
      const doctor = (await c.query("INSERT INTO doctors(name) VALUES('Custody Doctor') RETURNING id")).rows[0].id as string;
      const cat = (await c.query("SELECT id FROM expense_categories LIMIT 1")).rows[0].id as string;
      const move = (kind: string, dir: string, at: string, o: { amount?: number; product?: string; qty?: number; note?: string } = {}) => c.query(
        "INSERT INTO custody_moves(rep_id,kind,direction,move_date,amount,product_id,qty,note,created_by,created_at) VALUES($1,$2,$3,$4::date,$5,$6,$7,$8,$9,$4::timestamptz)",
        [rep, kind, dir, at, o.amount ?? null, o.product ?? null, o.qty ?? null, o.note ?? "", owner]);
      const expense = (amount: number, status: string, custody: boolean, at: string) => c.query(
        "INSERT INTO expenses(rep_id,category_id,expense_date,amount,description,status,paid_from_custody,created_at) VALUES($1,$2,$3::date,$4,'test',$5,$6,$3::timestamptz)", [rep, cat, at, amount, status, custody]);
      const visit = async (at: string, p: string, qty: number) => {
        const v = (await c.query("INSERT INTO visits(doctor_id,sales_rep_id,visited_at,notes,status) VALUES($1,$2,$3,'custody test visit','completed') RETURNING id", [doctor, rep, at])).rows[0].id;
        await c.query("INSERT INTO visit_items(visit_id,product_id,kind,quantity,sample_purpose) VALUES($1,$2,'sample',$3,'personal_use')", [v, p, qty]);
      };

      // cash: a settled first period is ignored afterwards
      await move("cash", "issue", "2026-10-01", { amount: 300 });
      await expense(300, "approved", true, "2026-10-02");
      await move("cash", "settle", "2026-10-03", { amount: 0 });
      await move("cash", "issue", "2026-11-01", { amount: 1000 });
      await move("cash", "return", "2026-11-02", { amount: 100 });
      await expense(150, "approved", true, "2026-11-03");
      await expense(50.5, "reimbursed", false, "2026-11-03"); // paid by the rep himself: not custody
      await expense(50, "pending", true, "2026-11-04");
      await expense(30, "rejected", true, "2026-11-04");
      await expense(80, "approved", false, "2026-11-04");
      // products: a sample before the first issue is not custody usage
      await visit("2026-10-20T09:00:00Z", product, 4);
      await move("product", "issue", "2026-11-01", { product, qty: 10 });
      await visit("2026-11-05T09:00:00Z", product, 3);
      await move("product", "return", "2026-11-06", { product, qty: 2 });
      await move("product", "adjust", "2026-11-07", { product, qty: -1, note: "تالفة" });
      await move("product", "issue", "2026-11-01", { product: product2, qty: 1 });
      await visit("2026-11-08T09:00:00Z", product2, 3);
      await c.query("INSERT INTO custody_assets(rep_id,name,category,condition,issued_on,issued_by) VALUES($1,'iPad','tablet','good','2026-11-01',$2),($1,'Stand','stand','new','2026-11-01',$2)", [rep, owner]);
      await c.query("UPDATE custody_assets SET returned_on='2026-11-09', return_condition='good', returned_by=$2, returned_at=now() WHERE rep_id=$1 AND name='Stand'", [rep, owner]);

      const s = await custodyState(c, rep);
      expect(s.cash).toMatchObject({ issued: 1000, returned: 100, spent: 150, pending: 50, balance: 750, available: 700 });
      const byName = Object.fromEntries(s.products.map(p => [p.product_name, p]));
      expect(byName["custody-test-product"]).toMatchObject({ issued: 10, returned: 2, adjusted: -1, used: 3, balance: 4 });
      expect(byName["custody-test-product-2"].balance).toBe(-2);
      expect(s.openAssets).toBe(1);
      expect(custodyBlocker(s)).toMatch("رصيد نقدي");

      // the rep cannot spend more than is free in his custody; a pending custody expense being edited frees its own amount
      await expect(checkCustodyFunds(c, rep, 700.01)).rejects.toThrow("أكبر من رصيد العهدة");
      await expect(checkCustodyFunds(c, rep, 750, 50)).resolves.toBeUndefined();
      // custody-paid and reimbursed together is impossible
      await expect(c.query("UPDATE expenses SET status='reimbursed' WHERE rep_id=$1 AND paid_from_custody AND status='approved'", [rep])).rejects.toThrow("expenses_custody_not_reimbursed");
    } finally { await c.query("ROLLBACK"); c.release(); }
  });
  it("closes the pool", async () => { await db!.end(); });
});
