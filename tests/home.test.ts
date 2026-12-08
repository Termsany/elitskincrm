import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { repDay, targetRow, teamLine } from "@/lib/home-core";

/* ───────────── the owner's morning screen: pure rules ───────────── */

const at = (hm: string) => ({ at: Date.parse(`2026-12-08T${hm}:00+03:00`), hm });
const now = Date.parse("2026-12-08T12:00:00+03:00");
const base = { visits: [], checkins: [], open: 0, planned: 0, done: 0, idle: true };

describe("a rep's day (repDay)", () => {
  it("a check-in alone starts the day", () => {
    expect(repDay({ ...base, checkins: [at("08:10"), at("09:30")], open: 2, planned: 5 }, now)).toEqual({ state: "active", startedAt: "08:10", lastAt: "09:30", sinceMin: 150 });
  });
  it("starts with the earliest of check-ins and visits, and the last activity is the latest of either", () => {
    expect(repDay({ ...base, visits: [at("07:50"), at("10:05")], checkins: [at("08:00"), at("11:40")] }, now)).toMatchObject({ startedAt: "07:50", lastAt: "11:40", sinceMin: 20 });
  });
  it("not started: idle on a work day, off otherwise", () => {
    expect(repDay(base, now)).toEqual({ state: "idle", startedAt: null, lastAt: null, sinceMin: null });
    expect(repDay({ ...base, idle: false }, now).state).toBe("off");
  });
  it("done only when the plan is done and no check-in is left open; paused after three quiet hours", () => {
    const v = [at("08:00")];
    expect(repDay({ ...base, visits: [at("11:00")], planned: 1, done: 1 }, now).state).toBe("done");
    expect(repDay({ ...base, visits: [at("11:00")], checkins: [at("11:30")], open: 1, planned: 1, done: 1 }, now).state).toBe("active");
    expect(repDay({ ...base, visits: v, planned: 3, done: 1 }, now).state).toBe("paused");
  });
});

describe("target rows (targetRow / teamLine)", () => {
  it("% of the month, where the month should be today, and the pace on the /sales scale", () => {
    expect(targetRow({ amount: 10000, units: 100 }, { amount: 2500, units: 25 }, { amount: 5000, units: 50 })).toEqual({ sold: 2500, target: 10000, pct: 25, due: 50, pace: 50 });
  });
  it("no target: no %, no tick, no pace", () => {
    expect(targetRow({ amount: 0, units: 0 }, { amount: 300, units: 3 }, { amount: 0, units: 0 })).toEqual({ sold: 300, target: 0, pct: null, due: null, pace: null });
  });
  it("the month end at the current pace is the sum of the reps' projections; none outside the current month", () => {
    const total = { target: { amount: 20000, units: 0 }, due: { amount: 8000, units: 0 }, sales: { amount: 9000, units: 0 } };
    expect(teamLine(total, [{ projected: { amount: 12000, units: 0 } }, { projected: { amount: 10500, units: 0 } }])).toMatchObject({ pct: 45, pace: 113, projected: 22500, projectedPct: 113 });
    expect(teamLine(total, [{ projected: null }])).toMatchObject({ projected: null, projectedPct: null });
  });
});

/* ───────────── against PostgreSQL: one connection, everything rolled back ───────────── */

const h = vi.hoisted(() => ({ c: null as pg.PoolClient | null, user: null as null | { id: string; role: string; name: string; email: string; manager?: boolean } }));
vi.mock("@/lib/db", () => {
  const query = (t: string, v?: unknown[]) => h.c!.query(t, v);
  return { query, pool: { query } };
});
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => h.user }));

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM visit_checkins LIMIT 0").then(() => true, () => false) : false;

describe.skipIf(!reachable)("the morning screen against PostgreSQL (rolled back)", async () => {
  const T = await import("@/lib/targets");
  const { MANAGER_HIDDEN_GROUPS } = await import("@/lib/admin-pending");
  const { managerDenied } = await import("@/lib/manager-scope");
  const { riyadhToday } = await import("@/lib/riyadh-day");
  const today = riyadhToday(), cur = today.slice(0, 7), year = Number(cur.slice(0, 4));
  const ids = {} as Record<"owner" | "manager" | "repA" | "repB" | "product" | "doctor" | "plan", string>;
  const as = (k: "owner" | "manager" | "repA" | "repB") => {
    h.user = k === "manager" ? { id: ids.manager, role: "admin", name: "M", email: "m", manager: true } : { id: ids[k], role: k === "owner" ? "admin" : "sales_rep", name: k, email: k };
  };

  beforeAll(async () => {
    h.c = await db!.connect();
    const q = (s: string, v: unknown[] = []) => h.c!.query(s, v).then(r => r.rows[0]?.id as string);
    await h.c.query("BEGIN");
    ids.owner = await q("INSERT INTO users(name,email,password_hash,role) VALUES('H Owner','h-owner@test.local','x','admin') RETURNING id");
    ids.manager = await q("INSERT INTO users(name,email,password_hash,role,job_title) VALUES('H Manager','h-mgr@test.local','x','admin','SALES MANAGER') RETURNING id");
    ids.repA = await q("INSERT INTO users(name,email,password_hash,role) VALUES('H Rep A','h-repa@test.local','x','sales_rep') RETURNING id");
    ids.repB = await q("INSERT INTO users(name,email,password_hash,role) VALUES('H Rep B','h-repb@test.local','x','sales_rep') RETURNING id");
    await h.c.query("INSERT INTO daftra_products(id,name,list_price) VALUES(990101,'ZZHOME Beta 50ml',100)");
    ids.product = await q("INSERT INTO products(name,daftra_product_id,rep_id) VALUES('ZZHOME-BETA',990101,$1) RETURNING id", [ids.repA]);
    await h.c.query("INSERT INTO daftra_item_products(item_key,product_id) VALUES('zzhome-beta 50ml',$1)", [ids.product]);
    await h.c.query("INSERT INTO daftra_invoices(id,no,invoice_date,client_id,client_name,net,total) VALUES(99100001,'H-1',$1,99101,'ZZ Home Clinic',500,575)", [`${cur}-01`]);
    await h.c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,net) VALUES(99100001,1,'ZZHOME-BETA 50ml',5,500)");
    await h.c.query("INSERT INTO sales_targets(year,product_id,basis,value) VALUES($1,$2,'amount',24000)", [year, ids.product]);
    ids.doctor = await q("INSERT INTO doctors(name,status) VALUES('د. منزل اختبار','active') RETURNING id");
    // rep A checked in at a clinic this morning and has not written the visit yet (never before today's Riyadh midnight)
    await h.c.query("INSERT INTO visit_checkins(rep_id,doctor_id,checked_in_at,client_key) VALUES($1,$2,GREATEST(now() - interval '20 minutes', date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh'),'h-k1')", [ids.repA, ids.doctor]);
    ids.plan = await q("INSERT INTO plans(user_id,period,period_start,period_end,status) VALUES($1,'weekly','2031-07-06','2031-07-12','pending') RETURNING id", [ids.repA]);
    await h.c.query("INSERT INTO plan_items(plan_id,doctor_id,planned_date,priority,sort_order) VALUES($1,$2,'2031-07-07','medium',0)", [ids.plan, ids.doctor]);
  });
  afterAll(async () => { h.user = null; await h.c?.query("ROLLBACK"); h.c?.release(); await db?.end(); });

  it("the reps today: a check-in starts the day and shows as open until its visit is saved", async () => {
    const { todayBoard } = await import("@/lib/visit-intel");
    const a = (await todayBoard()).board.find(r => r.rep_id === ids.repA)!;
    expect(a).toMatchObject({ state: "active", openCheckins: 1, visits: 0 });
    expect(a.startedAt).toMatch(/^\d\d:\d\d$/);
    expect((await todayBoard()).board.find(r => r.rep_id === ids.repB)!.startedAt).toBeNull();
  });

  it("the admin home: plans to approve carry their visit count; the sales manager never gets the owner's groups", async () => {
    const route = await import("@/app/api/admin/dashboard/route");
    as("repA");
    expect((await route.GET()).status).toBe(403);
    as("manager");
    const m = await (await route.GET()).json();
    expect(m.manager).toBe(true);
    expect(m.inbox.map((g: { key: string }) => g.key).filter((k: string) => MANAGER_HIDDEN_GROUPS.includes(k))).toEqual([]);
    expect(m.inbox.find((g: { key: string }) => g.key === "plans").items.find((i: { id: string }) => i.id === ids.plan).title).toContain("1 زيارة");
    expect(m.team.find((t: { rep_id: string }) => t.rep_id === ids.repA)).toMatchObject({ openCheckins: 1 });
    // collection is reached through «المالية» (/accounts), which the manager's scope closes
    expect(managerDenied("/accounts")).toBe(true);
  });

  it("the decisions queue (/work): one list for the owner; the sales manager never gets expenses, signatures or HR", async () => {
    const route = await import("@/app/api/admin/decisions/route");
    await h.c!.query("SAVEPOINT q");
    await h.c!.query("INSERT INTO service_requests(requester_id,kind,title,status) VALUES($1,'leave','إجازة اختبار القرارات','pending')", [ids.repA]);
    try {
      as("repA");
      expect((await route.GET()).status).toBe(403);
      as("owner");
      const owner = (await (await route.GET()).json()).groups as Array<{ key: string; noun: string[]; items: Array<{ id: string; title: string }> }>;
      expect(owner.find(g => g.key === "hr")?.items.some(i => i.title === "إجازة اختبار القرارات")).toBe(true);
      expect(owner.find(g => g.key === "plans")?.items.some(i => i.id === ids.plan)).toBe(true);
      expect(owner.every(g => g.noun.length === 2)).toBe(true);
      as("manager");
      const mgr = (await (await route.GET()).json()).groups as Array<{ key: string; items: Array<{ id: string }> }>;
      expect(mgr.map(g => g.key).filter(k => MANAGER_HIDDEN_GROUPS.includes(k))).toEqual([]);
      expect(mgr.find(g => g.key === "plans")?.items.some(i => i.id === ids.plan)).toBe(true);
      // the home summary counts the same groups the queue lists
      const home = await (await (await import("@/app/api/admin/dashboard/route")).GET()).json();
      expect(home.inbox.map((g: { key: string }) => g.key)).toEqual(mgr.map(g => g.key));
    } finally { await h.c!.query("ROLLBACK TO SAVEPOINT q"); }
  });

  it("the rep home card is his own «المتابعة»: same target, sales and daily need; no target, no card; nobody else reads it", async () => {
    const route = await import("@/app/api/my/home/route");
    as("repA");
    const goal = (await (await route.GET()).json()).goal;
    const follow = await T.followView(ids.repA, { kind: "month", month: cur }, today);
    expect(goal.target.amount).toBe(follow.summary.target.amount);
    expect(goal.target.amount).toBeGreaterThan(0);
    expect(goal.sales.amount).toBe(500);
    expect(goal.per_day).toEqual(follow.summary.per_day);
    expect(goal.products).toEqual([expect.objectContaining({ id: ids.product, sales: { amount: 500, units: 5 } })]);
    as("repB");
    expect((await (await route.GET()).json()).goal).toBeNull();
    for (const k of ["owner", "manager"] as const) { as(k); expect((await route.GET()).status).toBe(403); }
  });

  it("the rep home's «مطلوب منك» counts: overdue task, unconfirmed custody, a request sent back, an unread coaching report", async () => {
    const route = await import("@/app/api/my/home/route");
    as("repB");
    expect((await (await route.GET()).json()).act).toMatchObject({ tasks: { late: 0, today: 0, first: null }, custody: 0, request: null, coaching: null });
    const q = (s: string, v: unknown[]) => h.c!.query(s, v).then(r => r.rows[0]?.id as string);
    const task = await q("INSERT INTO tasks(title,assigned_to,created_by,due_date) VALUES('ZZ مهمة متأخرة',$1,$2,$3::date - 2) RETURNING id", [ids.repB, ids.owner, today]);
    await h.c!.query("INSERT INTO task_assignees(task_id,user_id) VALUES($1,$2)", [task, ids.repB]);
    await h.c!.query("INSERT INTO custody_moves(rep_id,kind,direction,move_date,amount,created_by) VALUES($1,'cash','issue',$2,100,$3)", [ids.repB, today, ids.owner]);
    const req = await q("INSERT INTO service_requests(requester_id,kind,title,status) VALUES($1,'leave','إجازة','needs_info') RETURNING id", [ids.repB]);
    const ride = await q("INSERT INTO coaching_rides(rep_id,coach_id,ride_date,status,shared_at) VALUES($1,$2,$3,'shared',now()) RETURNING id", [ids.repB, ids.manager, today]);
    expect((await (await route.GET()).json()).act).toMatchObject({ tasks: { late: 1, today: 0, first: "ZZ مهمة متأخرة" }, custody: 1, request: { id: req, hr: true }, coaching: ride });
  });
});
