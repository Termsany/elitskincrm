import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool, query } from "@/lib/db";

/**
 * /api/shared/payroll: what «المالية» reads for a month's salary slips. Unpaid leave counts only its days inside the
 * month; an expense is owed only while approved, not reimbursed and not paid from custody.
 */
const reachable = await query("SELECT 1").then(() => true, () => false);

describe.skipIf(!reachable)("shared/payroll", async () => {
  const route = await import("@/app/api/shared/payroll/route");
  const KEY = "test-shared-key", old = process.env.SHARED_API_KEY;
  const get = (qs: string, key = KEY) => route.GET(new Request(`http://crm/api/shared/payroll?${qs}`, { headers: { "x-api-key": key } }));
  let rep = "", ids: string[] = [], reqs: string[] = [];
  beforeAll(async () => {
    process.env.SHARED_API_KEY = KEY;
    rep = (await query<{ id: string }>("INSERT INTO users(name,email,password_hash,role,active) VALUES('مندوب القسيمة','payroll-rep@test.local','x','sales_rep',true) RETURNING id")).rows[0].id;
    const cat = (await query<{ id: string }>("SELECT id FROM expense_categories WHERE code='fuel'")).rows[0].id;
    const e = (date: string, amount: number, status: string, custody = false) => query<{ id: string }>(
      "INSERT INTO expenses(rep_id,category_id,expense_date,amount,status,paid_from_custody) VALUES($1,$2,$3,$4,$5,$6) RETURNING id", [rep, cat, date, amount, status, custody]).then(r => r.rows[0].id);
    ids = [await e("2031-03-10", 120, "approved"), await e("2031-02-20", 80, "approved"), await e("2031-03-11", 55, "pending"), await e("2031-03-12", 70, "reimbursed"),
      await e("2031-03-13", 60, "approved", true), await e("2031-04-02", 99, "approved")];
    const r = (kind: string, type: string | null, start: string, end: string | null, amount: number | null, inst: number | null) => query<{ id: string }>(
      "INSERT INTO service_requests(requester_id,kind,title,status,hr_type,start_date,end_date,amount,installments) VALUES($1,$2,'t','approved',$3,$4,$5,$6,$7) RETURNING id", [rep, kind, type, start, end, amount, inst]).then(x => x.rows[0].id);
    reqs = [await r("leave", "unpaid", "2031-02-27", "2031-03-03", null, null), await r("advance", null, "2031-03-01", null, 3000, 3), await r("leave", "annual", "2031-03-15", "2031-03-20", null, null)];
  });
  afterAll(async () => {
    await query("DELETE FROM expenses WHERE rep_id=$1", [rep]); await query("DELETE FROM service_requests WHERE requester_id=$1", [rep]); await query("DELETE FROM users WHERE id=$1", [rep]);
    process.env.SHARED_API_KEY = old; await pool.end().catch(() => {});
  });

  it("needs the shared key and a month", async () => {
    expect((await get("month=2031-03", "wrong")).status).toBe(403);
    expect((await get("month=2031-3")).status).toBe(400);
  });

  it("gives the month's unpaid days, the instalment due and only the expenses still owed", async () => {
    const j = await (await get("month=2031-03")).json() as { reps: Array<{ rep_id: string; unpaid_days: number; leave: Array<{ id: string; days: number }>; advances: Array<{ id: string; amount: number }>; expenses: Array<{ id: string; amount: number }> }> };
    const me = j.reps.find(x => x.rep_id === rep)!;
    expect(me.unpaid_days).toBe(3); // 1, 2 and 3 March of a leave that began in February
    expect(me.leave).toEqual([{ id: reqs[0], days: 3 }]);
    expect(me.advances.map(a => [a.id, a.amount])).toEqual([[reqs[1], 1000]]);
    // approved and dated up to the month's end; not the pending, reimbursed, custody-paid or April ones
    expect(me.expenses.map(x => x.id).sort()).toEqual([ids[0], ids[1]].sort());
  });
});
