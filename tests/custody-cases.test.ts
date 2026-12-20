import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { cashBalance, productBalance } from "@/lib/custody";

/**
 * The custody balances, pinned: the two worked examples the owner checks by hand, then the same figures from rows in
 * PostgreSQL through the real review and settlement code (one connection, everything rolled back, no notification sent).
 */
describe("custody balances — the two worked examples", () => {
  it("cash: issued 1,000, recovered 100, approved expense 300, pending 50 → balance 600, available 550", () => {
    expect(cashBalance({ issued: 1000, returned: 100, spent: 300, pending: 50 })).toMatchObject({ balance: 600, available: 550 });
  });
  it("samples: issued 10, returned 1, adjustment +2, used 3 → 8", () => {
    expect(productBalance({ product_id: "p", product_name: "P", issued: 10, returned: 1, adjusted: 2, used: 3 }).balance).toBe(8);
  });
});

const h = vi.hoisted(() => ({ c: null as pg.PoolClient | null, n: 0 }));
vi.mock("@/lib/db", () => {
  const query = (t: string, v?: unknown[]) => h.c!.query(t, v);
  // code that opens its own transaction (review, recordCustody) gets a savepoint inside the test's transaction
  const connect = async () => {
    const sp = `conn${++h.n}`;
    return {
      query: (t: string, v?: unknown[]) => /^\s*BEGIN/i.test(t) ? h.c!.query(`SAVEPOINT ${sp}`) : /^\s*COMMIT/i.test(t) ? h.c!.query(`RELEASE SAVEPOINT ${sp}`)
        : /^\s*ROLLBACK\s*$/i.test(t) ? h.c!.query(`ROLLBACK TO SAVEPOINT ${sp}`) : h.c!.query(t, v),
      release: () => {},
    };
  };
  return { query, pool: { query, connect } };
});
vi.mock("@/lib/notifications/notify", () => ({ notify: async () => ({ written: 0, created: 0 }) }));

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM custody_moves LIMIT 0").then(() => true, () => false) : false;

describe.skipIf(!reachable)("custody balances against PostgreSQL (rolled back)", async () => {
  const { custodyState, custodyOf, recordCustody, CustodyError } = await import("@/lib/custody");
  const { review, ExpenseError } = await import("@/lib/expenses");
  const ids = {} as Record<"rep" | "owner" | "product" | "doctor" | "cat" | "approved" | "pending" | "own", string>;
  const one = async (sql: string, v: unknown[] = []) => (await h.c!.query(sql, v)).rows[0]?.id as string;
  const expense = (amount: number, status: string, custody: boolean, at: string) => one(
    "INSERT INTO expenses(rep_id,category_id,expense_date,amount,description,status,paid_from_custody,created_at) VALUES($1,$2,$3::date,$4,'custody case',$5,$6,$3::timestamptz) RETURNING id", [ids.rep, ids.cat, at, amount, status, custody]);
  const move = (kind: string, dir: string, at: string, o: { amount?: number; qty?: number; note?: string } = {}) => h.c!.query(
    "INSERT INTO custody_moves(rep_id,kind,direction,move_date,amount,product_id,qty,note,created_by,created_at) VALUES($1,$2,$3,$4::date,$5,$6,$7,$8,$9,$4::timestamptz)",
    [ids.rep, kind, dir, at, o.amount ?? null, kind === "product" ? ids.product : null, o.qty ?? null, o.note ?? "", ids.owner]);
  const cash = async () => (await custodyState(h.c!, ids.rep)).cash;
  const isolated = (fn: () => Promise<void>) => async () => {
    await h.c!.query("SAVEPOINT one_test");
    try { await fn(); } finally { await h.c!.query("ROLLBACK TO SAVEPOINT one_test"); }
  };

  beforeAll(async () => {
    h.c = await db!.connect();
    await h.c.query("BEGIN");
    ids.owner = await one("INSERT INTO users(name,email,password_hash,role) VALUES('Case Owner','case-owner@test.local','x','admin') RETURNING id");
    ids.rep = await one("INSERT INTO users(name,email,password_hash,role) VALUES('Case Rep','case-rep@test.local','x','sales_rep') RETURNING id");
    ids.product = await one("INSERT INTO products(name) VALUES('custody-case-product') RETURNING id");
    ids.doctor = await one("INSERT INTO doctors(name) VALUES('Custody Case Doctor') RETURNING id");
    ids.cat = await one("SELECT id FROM expense_categories LIMIT 1");
    // cash: 1,000 handed over, 100 recovered, 300 spent and approved, 50 spent and waiting
    await move("cash", "issue", "2026-11-01", { amount: 1000 });
    await move("cash", "return", "2026-11-02", { amount: 100 });
    ids.approved = await expense(300, "approved", true, "2026-11-03");
    ids.pending = await expense(50, "pending", true, "2026-11-04");
    ids.own = await expense(80, "pending", false, "2026-11-04"); // paid from his own pocket: never custody
    // samples: 10 handed over, 1 returned, +2 found in a count, 3 given in a visit
    await move("product", "issue", "2026-11-01", { qty: 10 });
    await move("product", "return", "2026-11-02", { qty: 1 });
    await move("product", "adjust", "2026-11-03", { qty: 2, note: "جرد: وُجدت عبوتان" });
    const visit = await one("INSERT INTO visits(doctor_id,sales_rep_id,visited_at,notes,status) VALUES($1,$2,'2026-11-05T09:00:00Z','custody case visit','completed') RETURNING id", [ids.doctor, ids.rep]);
    await h.c.query("INSERT INTO visit_items(visit_id,product_id,kind,quantity,sample_purpose) VALUES($1,$2,'sample',3,'personal_use')", [visit, ids.product]);
  });
  afterAll(async () => { await h.c?.query("ROLLBACK"); h.c?.release(); await db?.end(); });

  it("the two worked examples from rows: cash 600 / 550 available, samples 8", async () => {
    const s = await custodyState(h.c!, ids.rep);
    expect(s.cash).toMatchObject({ issued: 1000, returned: 100, spent: 300, pending: 50, balance: 600, available: 550 });
    expect(s.products).toHaveLength(1);
    expect(s.products[0]).toMatchObject({ issued: 10, returned: 1, adjusted: 2, used: 3, balance: 8 });
  });

  it("rejecting the pending expense frees what it held: 600 available, the balance untouched, gone from the custody history", isolated(async () => {
    await review(ids.owner, [ids.pending], "reject", "ليست من العهدة", "");
    expect(await cash()).toMatchObject({ spent: 300, pending: 0, balance: 600, available: 600 });
    expect((await custodyOf(ids.rep, h.c!)).cashHistory.filter(e => e.type === "expense").map(e => e.amount)).toEqual([300]);
  }));

  it("approving it moves it from pending to spent once; it can never also be paid out to the rep", isolated(async () => {
    await review(ids.owner, [ids.pending], "approve", "", "");
    expect(await cash()).toMatchObject({ spent: 350, pending: 0, balance: 550, available: 550 });
    // custody already covered it: «صرف» is refused and nothing moves
    await expect(review(ids.owner, [ids.pending], "reimburse", "", "TR-1")).rejects.toBeInstanceOf(ExpenseError);
    await expect(review(ids.owner, [ids.pending], "reimburse", "", "TR-1")).rejects.toMatchObject({ status: 409 });
    expect(await cash()).toMatchObject({ spent: 350, pending: 0, balance: 550, available: 550 });
    // an expense from his own pocket is approved, then paid out: custody never sees it
    await review(ids.owner, [ids.own], "approve", "", "");
    await review(ids.owner, [ids.own], "reimburse", "", "TR-2");
    expect(await cash()).toMatchObject({ spent: 350, pending: 0, balance: 550, available: 550 });
    // approving twice is refused: the same expense is never counted a second time
    await expect(review(ids.owner, [ids.pending], "approve", "", "")).rejects.toMatchObject({ status: 409 });
  }));

  it("a settlement waits for the pending expense, records the balance it closed, and a second one finds nothing open", isolated(async () => {
    const settle = () => recordCustody(ids.owner, { kind: "cash", action: "settle", repId: ids.rep }, null, "2026-11-20");
    await expect(settle()).rejects.toMatchObject({ status: 409, message: expect.stringContaining("المعلّقة") });
    await review(ids.owner, [ids.pending], "reject", "ليست من العهدة", "");
    const { id } = await settle();
    expect((await h.c!.query("SELECT amount::float8 amount FROM custody_moves WHERE id=$1", [id])).rows[0].amount).toBe(600);
    expect(await cash()).toMatchObject({ issued: 0, returned: 0, spent: 0, pending: 0, balance: 0, available: 0, entries: 0 });
    await expect(settle()).rejects.toBeInstanceOf(CustodyError);
    await expect(settle()).rejects.toMatchObject({ status: 409 });
    expect((await h.c!.query("SELECT count(*)::int n FROM custody_moves WHERE rep_id=$1 AND kind='cash' AND direction='settle'", [ids.rep])).rows[0].n).toBe(1);
  }));
});
