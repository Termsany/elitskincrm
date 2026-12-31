import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { addDays } from "@/lib/fmt";
import { avgProgress, daysSince, visitsWithoutSale } from "@/lib/home-core";

describe("the rules of the home's cards", () => {
  it("visits without a sale: three or more in clinics linked to Daftra, and none of them bought", () => {
    expect(visitsWithoutSale({ linked: 3, sale: false })).toBe(true);
    expect(visitsWithoutSale({ linked: 2, sale: false })).toBe(false);
    expect(visitsWithoutSale({ linked: 9, sale: true })).toBe(false);
  });
  it("counts whole days and averages the open tasks", () => {
    expect(daysSince("2026-12-15", "2026-12-29")).toBe(14);
    expect(avgProgress([])).toBeNull();
    expect(avgProgress([{ progress: 0 }, { progress: 50 }, { progress: 130 }])).toBe(50);
  });
});

/* ───────────── against PostgreSQL: one connection, everything rolled back ───────────── */
const h = vi.hoisted(() => ({ c: null as pg.PoolClient | null, user: null as null | { id: string; role: string; name: string; email: string; manager?: boolean } }));
vi.mock("@/lib/db", () => { const query = (t: string, v?: unknown[]) => h.c!.query(t, v); return { query, pool: { query } }; });
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => h.user }));
const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM visits LIMIT 0").then(() => true, () => false) : false;

describe.skipIf(!reachable)("the home's cards against PostgreSQL (rolled back)", async () => {
  const lib = await import("@/lib/home-cards"), route = await import("@/app/api/admin/home-cards/route");
  const { itemDone } = await import("@/lib/rep-metrics");
  const today = "2031-05-22", id = {} as Record<string, string>; // a Thursday in a month with no other data
  const q = (s: string, v: unknown[] = []) => h.c!.query(s, v).then(r => r.rows[0]?.id as string);
  const visit = (doctor: string, day: string, status = "completed") => q("INSERT INTO visits(doctor_id,sales_rep_id,status,visited_at,notes) VALUES($1,$2,$3,($4 || ' 10:00+03')::timestamptz,'زيارة اختبار للبطاقات') RETURNING id", [doctor, id.rep, status, day]);
  const get = (qs = "") => route.GET(new Request(`http://t/api/admin/home-cards${qs}`));

  beforeAll(async () => {
    h.c = await db!.connect(); await h.c.query("BEGIN");
    id.owner = await q("INSERT INTO users(name,email,password_hash,role) VALUES('C Owner','c-owner@test.local','x','admin') RETURNING id");
    id.rep = await q("INSERT INTO users(name,email,password_hash,role) VALUES('C Rep','c-rep@test.local','x','sales_rep') RETURNING id");
    await h.c.query("INSERT INTO daftra_products(id,name,list_price) VALUES(990201,'ZZCARD 50ml',100)");
    id.product = await q("INSERT INTO products(name,daftra_product_id,rep_id) VALUES('ZZCARD',990201,$1) RETURNING id", [id.rep]);
    await h.c.query("INSERT INTO daftra_item_products(item_key,product_id) VALUES('zzcard 50ml',$1)", [id.product]);
    // three clinics: one that buys, one linked that does not, one with no Daftra customer
    for (const [k, client] of [["buys", 99201], ["quiet", 99202], ["loose", null]] as const) {
      id[`c_${k}`] = await q("INSERT INTO clinics(name,city,daftra_client_id) VALUES($1,'الرياض',$2) RETURNING id", [`ZZ ${k}`, client]);
      id[k] = await q("INSERT INTO doctors(name,status,classification,clinic_id,clinic_name,clinic_link_manual) VALUES($1,'active','A',$2,$3,true) RETURNING id", [`د. ${k}`, id[`c_${k}`], `ZZ ${k}`]);
    }
    await h.c.query("INSERT INTO daftra_invoices(id,no,invoice_date,client_id,client_name,net,total) VALUES(99200001,'C-1','2031-05-05',99201,'ZZ buys',500,575)");
    await h.c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,net) VALUES(99200001,1,'ZZCARD 50ml',5,500)");
    for (const k of ["buys", "quiet", "loose"]) for (const d of ["2031-04-02", "2031-04-20"]) await visit(id[k], d);
    id.v1 = await visit(id.buys, "2031-05-04"); id.v2 = await visit(id.quiet, "2031-05-06"); await visit(id.loose, "2031-04-22");
    await visit(id.loose, "2031-05-07", "cancelled"); // a cancelled visit is not a visit
  });
  afterAll(async () => { h.user = null; await h.c?.query("ROLLBACK"); h.c?.release(); await db?.end(); });

  it("doctors: visited, missed and late class A, and repeated visits judged only where Daftra can tell", async () => {
    const { summary, detail } = await lib.doctorsCard(today);
    const has = (k: "seen" | "missed" | "lateA" | "noSale", d: string) => detail[k].some(x => x.id === id[d]);
    expect(["buys", "quiet", "loose"].map(d => has("seen", d))).toEqual([true, true, false]);
    expect(has("missed", "loose")).toBe(true);
    expect(["buys", "quiet", "loose"].map(d => has("noSale", d))).toEqual([false, true, false]);
    expect(["buys", "quiet", "loose"].map(d => has("lateA", d))).toEqual([true, true, true]); // 14 days or more since 4, 6 May and 22 April
    expect(detail.noSale.find(x => x.id === id.quiet)).toMatchObject({ visits: 3, month: 1, reps: "C Rep" });
    expect(detail.unlinked.find(c => c.id === id.c_loose)).toMatchObject({ visits: 3 });
    expect(summary.visited + summary.missed).toBe(summary.total);
  });

  it("plan: done, missed and outside agree with the plan rule, and today's open item is not missed", async () => {
    const plan = await q("INSERT INTO plans(user_id,period,period_start,period_end,status) VALUES($1,'monthly','2031-05-01','2031-05-31','approved') RETURNING id", [id.rep]);
    for (const [d, day] of [["buys", "2031-05-04"], ["loose", "2031-05-07"], ["quiet", today], ["buys", "2031-05-28"]]) await h.c!.query("INSERT INTO plan_items(plan_id,doctor_id,planned_date,priority,sort_order) VALUES($1,$2,$3,'medium',0)", [plan, id[d], day]);
    const { summary, detail } = await lib.planCard(today);
    expect(summary).toEqual({ planned: 3, done: 1, pct: 33, missed: 1, today: 1, outside: 1 });
    expect(detail.missed.map(x => x.doctor_id)).toEqual([id.loose]);
    expect(detail.outside.map(x => x.id)).toEqual([id.v2]);
    expect((await h.c!.query(`SELECT count(*)::int n FROM plan_items pi JOIN plans p ON p.id=pi.plan_id WHERE p.id=$1 AND ${itemDone()}`, [plan])).rows[0].n).toBe(1);
  });

  it("samples: units, doctors and what came of them; custody figures for the owner only", async () => {
    for (const v of [id.v1, id.v2]) await h.c!.query("INSERT INTO visit_items(visit_id,product_id,kind,quantity) VALUES($1,$2,'sample',4)", [v, id.product]);
    await h.c!.query("INSERT INTO visit_items(visit_id,product_id,kind,quantity,approval_status) VALUES($1,$2,'sample',50,'rejected')", [id.v2, id.product]);
    await h.c!.query("INSERT INTO custody_moves(rep_id,kind,direction,move_date,product_id,qty,created_by,created_at) VALUES($1,'product','issue','2031-05-01',$2,20,$3,'2031-05-01')", [id.rep, id.product, id.owner]);
    const o = await lib.samplesCard(today, true), m = await lib.samplesCard(today, false);
    expect(o.summary).toMatchObject({ units: 8, doctors: 2, converted: 1, pending: 1, rate: 100 });
    expect(o.detail.custody!.find(r => r.id === id.rep)!.products).toEqual([{ name: "ZZCARD", received: 20, used: 8, left: 12 }]);
    expect(o.detail.doctors.map(d => [d.doctor_id, d.state])).toEqual([[id.quiet, "pending"], [id.buys, "converted"]]);
    expect(m.summary).not.toHaveProperty("custody"); expect(m.detail).not.toHaveProperty("custody");
    expect(m.summary.units).toBe(8);
  });

  it("tasks: open ones split into running and late, archived ones left out, and this month's finished ones", async () => {
    const before = (await lib.tasksCard(today)).summary;
    const task = (title: string, due: string, progress: number, status = "pending", extra = "") => q(`INSERT INTO tasks(title,assigned_to,created_by,due_date,progress,status${extra ? ",archived" : ""}) VALUES($1,$2,$3,$4,$5,$6${extra ? ",true" : ""}) RETURNING id`, [title, id.rep, id.owner, due, progress, status]);
    const late = await task("متأخرة", addDays(today, -1), 20); await task("اليوم", today, 60, "in_progress"); await task("مؤرشفة", today, 0, "pending", "x");
    const done = await task("مكتملة", today, 100, "completed"); await h.c!.query("UPDATE tasks SET completed_at='2031-05-10' WHERE id=$1", [done]);
    const { summary, detail } = await lib.tasksCard(today);
    expect([summary.open - before.open, summary.late - before.late, summary.running - before.running, summary.done - before.done]).toEqual([2, 1, 1, 1]);
    expect(summary.running + summary.late).toBe(summary.open);
    expect(detail.open.find(t => t.id === late)).toMatchObject({ late: true, progress: 20 });
    expect(detail.done.map(t => t.id)).toContain(done);
  });

  it("today: each visit with its result, and who is still in the plan", async () => {
    const v = await visit(id.buys, today); await h.c!.query("UPDATE visits SET outcome='interested' WHERE id=$1", [v]);
    const t = await lib.todayCard(today);
    expect(t.visits).toEqual([expect.objectContaining({ id: v, hm: "10:00", outcome: "interested", done: true })]);
    expect(t.left.map(x => x.doctor)).toEqual(["د. quiet"]);
  });

  it("the route: staff only, one card at a time, and no custody for the sales manager", async () => {
    h.user = { id: id.rep, role: "sales_rep", name: "r", email: "r" };
    expect((await get()).status).toBe(403);
    h.user = { id: id.owner, role: "admin", name: "m", email: "m", manager: true };
    expect((await get("?detail=cash")).status).toBe(400);
    const cards = await (await get()).json();
    expect(Object.keys(cards)).toEqual(["doctors", "plan", "samples", "tasks"]);
    expect(Object.values(cards).every(Boolean)).toBe(true);
    expect(cards.samples).not.toHaveProperty("custody");
    expect(await (await get("?detail=samples")).json()).not.toHaveProperty("custody");
    h.user = { id: id.owner, role: "admin", name: "o", email: "o" };
    expect(await (await get("?detail=samples")).json()).toHaveProperty("custody");
  });
});
