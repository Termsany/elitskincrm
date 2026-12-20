import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

// The real pool, with one switch: any statement whose text matches `h.failOn` is refused (as if the insert failed).
const h = vi.hoisted(() => ({ failOn: null as RegExp | null, session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: h.session }));
vi.mock("@/lib/db", async () => {
  const pg = (await import("pg")).default;
  const real = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 6 });
  const refuse = (sql: unknown) => { if (h.failOn && typeof sql === "string" && h.failOn.test(sql)) throw new Error("injected failure"); };
  const query = async (sql: string, values: unknown[] = []) => { refuse(sql); return real.query(sql, values); };
  const connect = async () => {
    const c = await real.connect();
    return new Proxy(c, { get(t, k) {
      if (k === "query") return async (sql: string, values?: unknown[]) => { refuse(sql); return t.query(sql, values); };
      const v = Reflect.get(t, k); return typeof v === "function" ? v.bind(t) : v;
    } });
  };
  const transaction = async <T,>(fn: (c: Awaited<ReturnType<typeof connect>>) => Promise<T>) => {
    const c = await connect();
    try { await c.query("BEGIN"); const out = await fn(c); await c.query("COMMIT"); return out; }
    catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    finally { c.release(); }
  };
  return { query, transaction, pool: { query, connect, end: () => real.end() } };
});

describe.skipIf(!TEST_DB.ok)(`withdrawing and sending a plan are all-or-nothing${dbSkipNote}`, async () => {
  const { pool, query } = await import("@/lib/db");
  const { PATCH } = await import("@/app/api/plans/[id]/route");
  const tag = `t-plan-atomic-${process.pid}`;
  const ids = { admin: "", rep: "", other: "", doctor: "" };
  const plans: string[] = [];
  const rep = () => ({ id: ids.rep, role: "sales_rep", name: "T Rep" }), admin = () => ({ id: ids.admin, role: "admin", name: "T Owner" });
  const patch = (id: string, body: unknown) => PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  const status = async (id: string) => (await query("SELECT status::text s FROM plans WHERE id=$1", [id])).rows[0].s as string;
  const count = async (sql: string, v: unknown[]) => (await query(`SELECT count(*)::int n FROM ${sql}`, v)).rows[0].n as number;
  /** A plan of the test rep in a far-future week of its own, with one visit. */
  let week = 0;
  const plan = async (st: string, owner = ids.rep) => {
    const start = (await query("SELECT ('2033-01-02'::date + 7 * $1::int)::text s", [week++])).rows[0].s as string; // Sundays from January 2033
    const id = (await query("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly',$2::date,$2::date+6,$3::plan_status) RETURNING id", [owner, start, st])).rows[0].id as string;
    await query("INSERT INTO plan_items(plan_id, doctor_id, planned_date, priority, sort_order) VALUES($1,$2,$3,'medium',0)", [id, ids.doctor, start]);
    plans.push(id); return id;
  };

  beforeAll(async () => {
    const user = async (n: string, role: string) => (await query("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,'x',$3::user_role) RETURNING id", [`T ${n}`, `${tag}-${n}@test.local`, role])).rows[0].id as string;
    ids.admin = await user("owner", "admin"); ids.rep = await user("rep", "sales_rep"); ids.other = await user("other", "sales_rep");
    ids.doctor = (await query("INSERT INTO doctors(name, clinic_name, city) VALUES($1,'T Clinic','Riyadh') RETURNING id", [`${tag} doctor`])).rows[0].id;
  });
  beforeEach(() => { h.failOn = null; h.session.mockReset(); });
  afterAll(async () => {
    h.failOn = null;
    const users = [ids.admin, ids.rep, ids.other].filter(Boolean);
    await query("DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])", [users]);
    await query("DELETE FROM plans WHERE id = ANY($1::uuid[])", [plans]); // items and notifications cascade
    if (ids.doctor) await query("DELETE FROM doctors WHERE id=$1", [ids.doctor]);
    await query("DELETE FROM task_notifications WHERE user_id = ANY($1::uuid[])", [users]);
    await query("DELETE FROM users WHERE id = ANY($1::uuid[])", [users]);
    await pool.end();
  });

  it("withdraw: when the audit row cannot be written the plan stays «pending»", async () => {
    const id = await plan("pending");
    h.session.mockResolvedValue(rep());
    h.failOn = /INSERT INTO audit_logs/;
    await expect(patch(id, { withdraw: true })).rejects.toThrow("injected failure");
    expect(await status(id)).toBe("pending");
    expect(await count("audit_logs WHERE entity='plan' AND entity_id=$1", [id])).toBe(0);
    h.failOn = null;
    expect((await patch(id, { withdraw: true })).status).toBe(200);
    expect(await status(id)).toBe("draft");
    expect(await count("audit_logs WHERE entity='plan' AND entity_id=$1 AND action='withdrawn'", [id])).toBe(1);
  });

  it("submit: when the notification cannot be recorded the plan stays a draft, and a retry sends it once", async () => {
    const id = await plan("draft");
    h.session.mockResolvedValue(rep());
    h.failOn = /INSERT INTO task_notifications/;
    await expect(patch(id, { submit: true })).rejects.toThrow("injected failure");
    expect(await status(id)).toBe("draft");
    expect(await count("task_notifications WHERE plan_id=$1", [id])).toBe(0);
    h.failOn = null;
    expect((await patch(id, { submit: true })).status).toBe(200);
    expect(await status(id)).toBe("pending");
    expect(await count("task_notifications WHERE plan_id=$1 AND kind='plan_pending' AND user_id=$2", [id, ids.admin])).toBe(1);
    expect((await patch(id, { submit: true })).status).toBe(409);
  });

  it("approve against withdraw at the same moment: exactly one wins, the other answers a clear 409", async () => {
    const wins = { approve: 0, withdraw: 0 };
    for (let i = 0; i < 16; i++) {
      const id = await plan("pending");
      // each PATCH reads the session once, in call order
      const order = i % 2 ? ["withdraw", "approve"] as const : ["approve", "withdraw"] as const;
      for (const who of order) h.session.mockResolvedValueOnce(who === "approve" ? admin() : rep());
      const res = await Promise.all(order.map(who => patch(id, who === "approve" ? { status: "approved" } : { withdraw: true })));
      const by = Object.fromEntries(order.map((who, n) => [who, res[n]])) as Record<"approve" | "withdraw", Response>;
      expect([by.approve.status, by.withdraw.status].sort()).toEqual([200, 409]);
      const final = await status(id), loser = by.approve.status === 409 ? by.approve : by.withdraw;
      expect((await loser.json()).error).toMatch(/حدّث الصفحة/);
      if (by.approve.status === 200) {
        wins.approve++; expect(final).toBe("approved");
        expect(await count("audit_logs WHERE entity='plan' AND entity_id=$1 AND action='withdrawn'", [id])).toBe(0);
      } else {
        wins.withdraw++; expect(final).toBe("draft");
        expect(await count("audit_logs WHERE entity='plan' AND entity_id=$1 AND action='approved'", [id])).toBe(0);
        expect(await count("task_notifications WHERE plan_id=$1 AND kind='plan_approved'", [id])).toBe(0);
      }
      expect(await count("audit_logs WHERE entity='plan' AND entity_id=$1", [id])).toBe(1);
      await query("DELETE FROM plans WHERE id=$1", [id]); // free the week for the next round
    }
    expect(wins.approve + wins.withdraw).toBe(16);
  });

  it("ownership, status and the no-overlap rule still hold", async () => {
    const pending = await plan("pending");
    h.session.mockResolvedValue({ id: ids.other, role: "sales_rep", name: "T Other" });
    expect((await patch(pending, { withdraw: true })).status).toBe(409);
    expect((await patch(pending, { submit: true })).status).toBe(403);
    expect(await status(pending)).toBe("pending");
    const approved = await plan("approved");
    h.session.mockResolvedValue(rep());
    expect((await patch(approved, { withdraw: true })).status).toBe(409);
    expect(await status(approved)).toBe("approved");
    // a second plan over an approved week cannot be approved
    const start = (await query("SELECT period_start::text s FROM plans WHERE id=$1", [approved])).rows[0].s;
    const twin = (await query("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly',$2::date,$2::date+6,'pending') RETURNING id", [ids.rep, start])).rows[0].id as string;
    plans.push(twin);
    h.session.mockResolvedValue(admin());
    const r = await patch(twin, { status: "approved" });
    expect(r.status).toBe(409);
    expect(await status(twin)).toBe("pending");
  });
});
