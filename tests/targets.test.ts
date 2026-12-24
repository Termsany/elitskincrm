import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { convert, monthLockedFor, planYear, sumIn, unitMix, withMix, type Typed } from "@/lib/targets-core";

/* ───────────── the rules (pure) ───────────── */

describe("target conversion and the basis rule", () => {
  it("money → units and units → money at the Daftra price; nothing converts without a price", () => {
    expect(convert({ basis: "amount", value: 1000 }, 250)).toEqual({ amount: 1000, units: 4 });
    expect(convert({ basis: "units", value: 4 }, 250)).toEqual({ amount: 1000, units: 4 });
    expect(convert({ basis: "amount", value: 1000 }, null)).toEqual({ amount: 1000, units: null });
    expect(convert({ basis: "units", value: 4 }, 0)).toEqual({ amount: null, units: 4 });
  });
  it("what the owner typed stays the basis: a price change moves only the other side", () => {
    const units: Typed = { basis: "units", value: 120 }, money: Typed = { basis: "amount", value: 30000 };
    expect(convert(units, 250).amount).toBe(30000);
    expect(convert(units, 300).amount).toBe(36000); // typed units, money follows the new price
    expect(convert(money, 250).units).toBe(120);
    expect(convert(money, 300).units).toBe(100); // typed money, units follow the new price
    expect(planYear(2026, units, new Map(), 300).annual).toMatchObject({ basis: "units", value: 120, amount: 36000, units: 120 });
  });
  it("the year split: typed months stay, empty months share what is left, over the target is flagged", () => {
    const p = planYear(2026, { basis: "amount", value: 12000 }, new Map([["2026-01", { basis: "amount", value: 2000 } as Typed]]), 100);
    expect(p.months[0]).toMatchObject({ amount: 2000, auto: false });
    // 10,000 over 11 months in whole halalas: the first takes the extra halala (was 10000 / 11 before the halala split)
    expect(p.months[1]).toMatchObject({ amount: 909.1, auto: true });
    expect(p.months[2]).toMatchObject({ amount: 909.09, auto: true });
    expect(p.remainder).toBe(10000); expect(p.over).toBe(false);
    const over = planYear(2026, { basis: "amount", value: 1000 }, new Map([["2026-03", { basis: "units", value: 11 } as Typed]]), 100);
    expect(over.over).toBe(true); expect(over.remainder).toBe(-100);
    expect(over.months.filter(c => c.auto).every(c => c.amount === 0)).toBe(true);
    // mixed bases need a price
    expect(sumIn([{ basis: "units", value: 2 }], "amount", null)).toBeNull();
  });
  it("units of different products are listed per product, never added into one number", () => {
    expect(unitMix([{ name: "علبة", units: 3 }, { name: "كيت", units: 2 }, { name: "علبة", units: 4 }, { name: "فارغ", units: 0 }])).toEqual([{ name: "علبة", units: 7 }, { name: "كيت", units: 2 }]);
    expect(withMix({ amount: 900, units: 9 }, [{ name: "علبة", units: 7 }, { name: "كيت", units: 2 }]).by).toHaveLength(2);
    // one product: the figure stays as it was
    expect(withMix({ amount: 700, units: 7 }, [{ name: "علبة", units: 7 }])).toEqual({ amount: 700, units: 7 });
  });
  it("past months are locked for the rep, never for the owner", () => {
    expect(monthLockedFor(false, "2026-11", "2026-12-05")).toBe(true);
    expect(monthLockedFor(false, "2026-12", "2026-12-05")).toBe(false);
    expect(monthLockedFor(true, "2026-01", "2026-12-05")).toBe(false);
  });
});

/* ───────────── against PostgreSQL: one connection, everything rolled back ───────────── */

const h = vi.hoisted(() => ({ c: null as pg.PoolClient | null, user: null as null | { id: string; role: string; name: string; email: string; manager?: boolean } }));
vi.mock("@/lib/db", () => {
  const query = (t: string, v?: unknown[]) => h.c!.query(t, v);
  let n = 0;
  const transaction = async <T,>(fn: (c: pg.PoolClient) => Promise<T>) => {
    const sp = `t${++n}`;
    await h.c!.query(`SAVEPOINT ${sp}`);
    try { const out = await fn(h.c!); await h.c!.query(`RELEASE SAVEPOINT ${sp}`); return out; }
    catch (e) { await h.c!.query(`ROLLBACK TO SAVEPOINT ${sp}`); throw e; }
  };
  return { query, transaction, pool: { query, connect: async () => Object.assign(Object.create(h.c!), { release: () => {} }) } };
});
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => h.user }));

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM sales_targets LIMIT 0").then(() => true, () => false) : false;

describe.skipIf(!reachable)("targets against PostgreSQL (rolled back)", async () => {
  const T = await import("@/lib/targets");
  const { riyadhToday } = await import("@/lib/riyadh-day");
  const today = riyadhToday(), cur = today.slice(0, 7), year = Number(cur.slice(0, 4));
  const past = `${year}-01`;
  const ids = {} as Record<"owner" | "manager" | "repA" | "repB" | "product" | "c1" | "c2", string>;
  const owner = () => ({ id: ids.owner, role: "admin" }), manager = () => ({ id: ids.manager, role: "admin", manager: true });
  const repA = () => ({ id: ids.repA, role: "sales_rep" }), repB = () => ({ id: ids.repB, role: "sales_rep" });

  beforeAll(async () => {
    h.c = await db!.connect();
    const q = (s: string, v: unknown[] = []) => h.c!.query(s, v).then(r => r.rows[0]?.id as string);
    await h.c.query("BEGIN");
    ids.owner = await q("INSERT INTO users(name,email,password_hash,role) VALUES('T Owner','t-owner@test.local','x','admin') RETURNING id");
    ids.manager = await q("INSERT INTO users(name,email,password_hash,role,job_title) VALUES('T Manager','t-mgr@test.local','x','admin','SALES MANAGER') RETURNING id");
    ids.repA = await q("INSERT INTO users(name,email,password_hash,role) VALUES('T Rep A','t-repa@test.local','x','sales_rep') RETURNING id");
    ids.repB = await q("INSERT INTO users(name,email,password_hash,role) VALUES('T Rep B','t-repb@test.local','x','sales_rep') RETURNING id");
    await h.c.query("INSERT INTO daftra_products(id,name,list_price) VALUES(990001,'ZZTEST Alpha 30ml',100)");
    ids.product = await q("INSERT INTO products(name,daftra_product_id,rep_id) VALUES('ZZTEST-ALPHA',990001,$1) RETURNING id", [ids.repA]);
    await h.c.query("INSERT INTO daftra_item_products(item_key,product_id) VALUES('zztest-alpha 30ml',$1)", [ids.product]);
    ids.c1 = await q("INSERT INTO clinics(name,city,daftra_client_id) VALUES('ZZ Clinic One','Riyadh',99001) RETURNING id");
    ids.c2 = await q("INSERT INTO clinics(name,city,daftra_client_id) VALUES('ZZ Clinic Two','Jeddah',99002) RETURNING id");
    const d1 = `${cur}-01`;
    await h.c.query(`INSERT INTO daftra_invoices(id,no,invoice_date,client_id,client_name,net,total) VALUES
      (99000001,'T-1',$1,99001,'ZZ Clinic One',300,345),(99000002,'T-2',$1,99002,'ZZ Clinic Two',100,115),(99000003,'T-3',$2,99001,'ZZ Clinic One',900,1035)`, [d1, `${past}-10`]);
    await h.c.query(`INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,net) VALUES
      (99000001,1,'ZZTEST-ALPHA 30ml',3,300),(99000002,1,'ZZTEST-ALPHA 30ml',1,100),(99000003,1,'ZZTEST-ALPHA 30ml',9,900)`);
  });
  afterAll(async () => { await h.c?.query("ROLLBACK"); h.c?.release(); await db?.end(); });

  it("one owner: the view credits the product's one rep the whole line; a closed month keeps its frozen split", async () => {
    const live = async () => (await h.c!.query("SELECT rep_id::text rep_id, value::float8 v FROM daftra_sales_v WHERE invoice_id=99000001")).rows;
    expect(await live()).toEqual([{ rep_id: ids.repA, v: 300 }]);
    await T.setProductOwner(owner(), ids.product, ids.repB);
    expect(await live()).toEqual([{ rep_id: ids.repB, v: 300 }]);
    // a frozen (closed-month) attribution wins over today's owner, split n ways as it was
    await h.c!.query("INSERT INTO daftra_sales_attrib(invoice_id,line,month,product_id,rep_id,n) VALUES(99000003,1,$1,$2,$3,2),(99000003,1,$1,$2,$4,2)", [`${past}-01`, ids.product, ids.repA, ids.repB]);
    const frozen = (await h.c!.query("SELECT rep_id::text rep_id, value::float8 v FROM daftra_sales_v WHERE invoice_id=99000003 ORDER BY rep_id")).rows;
    expect(frozen.map(r => r.v)).toEqual([450, 450]);
    await T.setProductOwner(owner(), ids.product, ids.repA);
    expect(await live()).toEqual([{ rep_id: ids.repA, v: 300 }]);
    await expect(T.setProductOwner(manager(), ids.product, ids.repB)).rejects.toMatchObject({ status: 403 });
  });

  it("the annual target keeps the owner's basis; a Daftra price change recomputes the other side", async () => {
    const plan = async () => (await T.yearPlans(year, (await T.productList()).filter(p => p.id === ids.product))).get(ids.product)!;
    await T.setAnnual(owner(), { year, product_id: ids.product, reason: "سبب للاختبار", basis: "units", value: 120 });
    expect((await plan()).annual).toMatchObject({ basis: "units", value: 120, amount: 12000, units: 120 });
    await h.c!.query("UPDATE daftra_products SET list_price=150 WHERE id=990001");
    expect((await plan()).annual).toMatchObject({ basis: "units", value: 120, amount: 18000 });
    await T.setAnnual(owner(), { year, product_id: ids.product, reason: "سبب للاختبار", basis: "amount", value: 12000 });
    expect((await plan()).annual).toMatchObject({ basis: "amount", value: 12000, units: 80 });
    await h.c!.query("UPDATE daftra_products SET list_price=100 WHERE id=990001");
    expect((await plan()).annual).toMatchObject({ basis: "amount", value: 12000, units: 120 });
    // only the owner sets it
    await expect(T.setAnnual(manager(), { year, product_id: ids.product, basis: "amount", value: 1 })).rejects.toMatchObject({ status: 403 });
    await expect(T.setAnnual(repA(), { year, product_id: ids.product, basis: "amount", value: 1 })).rejects.toMatchObject({ status: 403 });
  });

  it("distribution: over the target is refused, under it is allowed; past months are locked for the rep only", async () => {
    await T.setAnnual(owner(), { year, product_id: ids.product, reason: "سبب للاختبار", basis: "amount", value: 12000 });
    // all 12 months automatic (1000 each); the rep's save writes his past months down at 1000 so they never move
    const pastN = Number(cur.slice(5, 7)) - 1;
    expect(await T.setMonths(repA(), { year, product_id: ids.product, months: [{ month: cur, basis: "amount", value: 1000 }] }, today)).toMatchObject({ remainder: 12000 - 1000 * (pastN + 1) });
    const frozen = (await h.c!.query("SELECT count(*)::int n, COALESCE(sum(value),0)::float8 v FROM sales_target_months WHERE product_id=$1 AND month < $2::date", [ids.product, `${cur}-01`])).rows[0];
    expect(frozen).toEqual({ n: pastN, v: 1000 * pastN });
    await expect(T.setMonths(repA(), { year, product_id: ids.product, months: [{ month: cur, basis: "amount", value: 12000 - 1000 * pastN + 1 }] }, today)).rejects.toMatchObject({ status: 409 });
    if (past < cur) {
      await expect(T.setMonths(repA(), { year, product_id: ids.product, months: [{ month: past, basis: "amount", value: 100 }] }, today)).rejects.toMatchObject({ status: 403 });
      await expect(T.setClinics(repA(), { month: past, product_id: ids.product, rows: [] }, today)).rejects.toMatchObject({ status: 403 });
      await T.setMonths(owner(), { year, product_id: ids.product, months: [{ month: past, basis: "amount", value: 100 }] }, today);
      await T.setMonths(owner(), { year, product_id: ids.product, months: [{ month: past, basis: "amount", value: null }] }, today);
    }
    // not his product, or the sales manager: refused
    await expect(T.setMonths(repB(), { year, product_id: ids.product, months: [{ month: cur, basis: "amount", value: 1 }] }, today)).rejects.toMatchObject({ status: 403 });
    await expect(T.setMonths(manager(), { year, product_id: ids.product, months: [{ month: cur, basis: "amount", value: 1 }] }, today)).rejects.toMatchObject({ status: 403 });
    // clinics: never more than the month (1000), less is fine (units count at the Daftra price)
    await expect(T.setClinics(repA(), { month: cur, product_id: ids.product, rows: [{ clinic_id: ids.c1, basis: "amount", value: 750 }, { clinic_id: ids.c2, basis: "units", value: 3 }] }, today)).rejects.toMatchObject({ status: 409 });
    expect(await T.setClinics(repA(), { month: cur, product_id: ids.product, rows: [{ clinic_id: ids.c1, basis: "amount", value: 750 }] }, today)).toMatchObject({ remainder: 250 });
    // without a Daftra price the split must use the annual basis
    await h.c!.query("UPDATE products SET daftra_product_id=NULL WHERE id=$1", [ids.product]);
    await expect(T.setMonths(repA(), { year, product_id: ids.product, months: [{ month: cur, basis: "units", value: 5 }] }, today)).rejects.toMatchObject({ status: 400 });
    await h.c!.query("UPDATE products SET daftra_product_id=990001 WHERE id=$1", [ids.product]);
  });

  it("permissions on the API: owner writes, the sales manager reads only, a rep sees and splits only his own", async () => {
    const route = await import("@/app/api/sales/route");
    const post = (b: object) => route.POST(new Request("http://x/api/sales", { method: "POST", body: JSON.stringify(b) }));
    const get = (qs: string) => route.GET(new Request(`http://x/api/sales?${qs}`));
    h.user = { id: ids.manager, role: "admin", name: "M", email: "m", manager: true };
    expect((await post({ action: "annual", year, product_id: ids.product, basis: "amount", value: 5 })).status).toBe(403);
    expect((await post({ action: "months", year, product_id: ids.product, months: [{ month: cur, basis: "amount", value: 1 }] })).status).toBe(403);
    expect((await get(`view=team&month=${cur}`)).status).toBe(200);
    for (const qs of [`view=follow&month=${cur}&rep=${ids.repA}`, `view=follow&year=${year}&rep=${ids.repA}`, `view=products&month=${cur}`, `view=targets&year=${year}`,
      `view=year&year=${year}&rep=${ids.repA}`, `view=month&month=${cur}&rep=${ids.repA}`, `view=invoices&clinic=${ids.c1}&month=${cur}&rep=${ids.repA}`])
      expect((await get(qs)).status, qs).toBe(200);
    const inv = await (await get(`view=invoices&clinic=${ids.c1}&month=${cur}&rep=${ids.repA}`)).json();
    expect(inv.invoices).toEqual([expect.objectContaining({ no: "T-1", amount: 300, units: 3 })]);
    const items = await import("@/app/api/admin/sales/items/route");
    expect((await items.GET(new Request(`http://x/api/admin/sales/items?year=${year}`))).status).toBe(200);
    const report = await import("@/app/api/admin/sales/clinics-report/route");
    const rep = await (await report.GET(new Request(`http://x/api/admin/sales/clinics-report?month=${cur}`))).json();
    expect(rep.receivables).toBe(false);
    h.user = { id: ids.repB, role: "sales_rep", name: "B", email: "b" };
    expect((await get(`view=team&month=${cur}`)).status).toBe(403);
    expect((await get(`view=products&month=${cur}`)).status).toBe(403);
    const mine = await (await get(`view=follow&month=${cur}&rep=${ids.repA}`)).json();
    expect(mine.rep.id).toBe(ids.repB); // ?rep= is ignored for a rep
    expect((await post({ action: "annual", year, product_id: ids.product, basis: "amount", value: 5 })).status).toBe(403);
    expect((await post({ action: "clinics", month: cur, product_id: ids.product, rows: [] })).status).toBe(403);
    h.user = { id: ids.repA, role: "sales_rep", name: "A", email: "a" };
    expect((await post({ action: "months", year, product_id: ids.product, months: [{ month: cur, basis: "amount", value: 1000 }] })).status).toBe(200);
    h.user = { id: ids.owner, role: "admin", name: "O", email: "o" };
    expect((await post({ action: "annual", year, product_id: ids.product, basis: "amount", value: 12000, reason: "سبب للاختبار" })).status).toBe(200);
    h.user = null;
  });

  it("every surface shows the same month target and sales for a rep", async () => {
    // the owner raises the year and gives this month 2000 (the past months stay as written)
    await T.setAnnual(owner(), { year, product_id: ids.product, reason: "سبب للاختبار", basis: "amount", value: 13000 });
    await T.setMonths(owner(), { year, product_id: ids.product, months: [{ month: cur, basis: "amount", value: 2000 }] }, today);
    const { salesPace } = await import("@/lib/sales-pace");
    const [mt, follow, team, share, pace, annual] = await Promise.all([
      T.monthTargets([ids.repA], cur), T.followView(ids.repA, { kind: "month", month: cur }, today), T.teamView({ kind: "month", month: cur }, today),
      T.repMonthShare(ids.repA, cur, today), salesPace(today, ids.repA, { sources: false }), T.annualByRep(year, [ids.repA]),
    ]);
    const row = team.reps.find(r => r.rep_id === ids.repA)!;
    expect(mt.get(ids.repA)).toBe(2000);
    expect(follow.summary.target.amount).toBe(2000);
    expect(row.target.amount).toBe(2000);
    expect(share?.target.amount).toBe(2000);
    expect(pace.reps[0].target).toBe(2000);
    expect(annual.get(ids.repA)?.amount).toBe(13000);
    // sales this month: invoices T-1 (300) and T-2 (100) — both go to the product's one rep
    expect(follow.summary.sales.amount).toBe(400);
    expect(row.sales.amount).toBe(400);
    expect(share?.sales.amount).toBe(400);
    expect(share?.per_day).toEqual(follow.summary.per_day);
    expect(Math.round(pace.reps[0].actual)).toBe(400);
    // the clinic split shows against sales; the clinic outside it is «خارج التوزيع»
    expect(follow.clinics.find(c => c.clinic_id === ids.c1)).toMatchObject({ target: { amount: 750 }, sales: { amount: 300 } });
    expect(follow.out.amount).toBe(100);
  });

  it("one team sales figure: «الفريق» and the pace agree, and the company total does not move when a rep leaves", async () => {
    const { salesPace } = await import("@/lib/sales-pace");
    const both = async () => { const [team, pace] = await Promise.all([T.teamView({ kind: "month", month: cur }, today), salesPace(today, null, { sources: false })]); return { team, pace }; };
    const before = await both();
    expect(Math.round(before.team.total.sales.amount ?? 0)).toBe(before.pace.team.actual);
    expect(before.team.company).toBe(Math.round(((before.team.total.sales.amount ?? 0) + before.team.unassigned) * 100) / 100);
    await h.c!.query("UPDATE users SET active=false WHERE id=$1", [ids.repA]);
    try {
      const after = await both();
      expect(after.team.reps.some(r => r.rep_id === ids.repA)).toBe(false);
      // the two screens still agree, and every riyal is still in the company total: his open-month sales wait under «بلا مندوب»
      // (or stay his under «مناديب سابقين» once the month's attribution is frozen)
      expect(Math.round(after.team.total.sales.amount ?? 0)).toBe(after.pace.team.actual);
      expect(after.team.company).toBe(before.team.company);
      expect(Math.round((after.team.former + after.team.unassigned) * 100)).toBe(Math.round((before.team.former + before.team.unassigned + 400) * 100));
    } finally { await h.c!.query("UPDATE users SET active=true WHERE id=$1", [ids.repA]); }
  });

  it("a rep's month target: split by the products' current shares, past months kept, the annual target grows to fit; owner only", async () => {
    const q = (t: string, v: unknown[] = []) => h.c!.query(t, v).then(r => r.rows[0]?.id as string);
    await h.c!.query("INSERT INTO daftra_products(id,name,list_price) VALUES(990002,'ZZTEST Beta',100),(990003,'ZZTEST Gamma',50)");
    const p2 = await q("INSERT INTO products(name,daftra_product_id,rep_id) VALUES('ZZTEST-BETA',990002,$1) RETURNING id", [ids.repB]);
    const p3 = await q("INSERT INTO products(name,daftra_product_id,rep_id) VALUES('ZZTEST-GAMMA',990003,$1) RETURNING id", [ids.repB]);
    await T.setAnnual(owner(), { year, product_id: p2, reason: "سبب للاختبار", basis: "amount", value: 1200 }); // 100 a month
    await T.setAnnual(owner(), { year, product_id: p3, reason: "سبب للاختبار", basis: "units", value: 12 }); // 1 unit = 50 a month
    const pastN = Number(cur.slice(5, 7)) - 1;
    const dry = await T.setRepMonth(owner(), { rep_id: ids.repB, month: cur, amount: 3000, dry: true }, today);
    expect(dry.saved).toBe(false);
    expect(Object.fromEntries(dry.changes.map(c => [c.product_id, [c.before, c.after]]))).toEqual({ [p2]: [100, 2000], [p3]: [50, 1000] });
    expect((await h.c!.query("SELECT count(*)::int n FROM sales_target_months WHERE product_id = ANY($1::uuid[])", [[p2, p3]])).rows[0].n).toBe(0);
    await T.setRepMonth(owner(), { rep_id: ids.repB, month: cur, amount: 3000 }, today);
    const goals = await T.repMonthGoals(cur, today);
    expect(goals.reps.find(r => r.rep_id === ids.repB)!.target).toBe(3000);
    // earlier months stay at their old share; the annual target only grows when the months exceed it
    const plans = await T.yearPlans(year, (await T.productList(ids.repB)));
    const b = plans.get(p2)!;
    expect(b.months.slice(0, pastN).every(m => m.amount === 100)).toBe(true);
    expect(b.annual!.value).toBe(Math.max(1200, 100 * pastN + 2000));
    expect(plans.get(p3)!.annual).toMatchObject({ basis: "units", value: Math.max(12, pastN + 20) });
    await expect(T.setRepMonth(manager(), { rep_id: ids.repB, month: cur, amount: 1 }, today)).rejects.toMatchObject({ status: 403 });
    await expect(T.setRepMonth(repB(), { rep_id: ids.repB, month: cur, amount: 1 }, today)).rejects.toMatchObject({ status: 403 });
    await expect(T.setRepMonth(owner(), { rep_id: ids.repB, month: cur, amount: 0 }, today)).rejects.toMatchObject({ status: 400 });
  });
  it("a rep with two products: target, sales, remaining and daily need are given per product", async () => {
    const mix = { target: [{ name: "علبة", units: 10 }, { name: "كيت", units: 4 }], sales: [{ name: "علبة", units: 12 }, { name: "كيت", units: 1 }] };
    const sm = T.summarize({ amount: 1400, units: 14 }, { amount: 1300, units: 13 }, cur + "-01", today, today, new Set(), mix);
    expect(sm.target.by).toEqual(mix.target);
    expect(sm.sales.by).toEqual(mix.sales);
    // the sum says 1 unit is left; in fact 3 kits are left and the boxes are 2 over
    expect(sm.remaining.units).toBe(1);
    expect(sm.remaining.by).toEqual([{ name: "كيت", units: 3 }, { name: "علبة", units: -2 }]);
    // one product only: no breakdown, the figures are as before
    expect(T.summarize({ amount: 1000, units: 10 }, { amount: 500, units: 5 }, cur + "-01", today, today).sales).toEqual({ amount: 500, units: 5 });
    const follow = await T.followView(ids.repB, { kind: "month", month: cur }, today);
    expect(follow.summary.target.by?.map(x => x.name).sort()).toEqual(["ZZTEST-BETA", "ZZTEST-GAMMA"]);
    const row = (await T.teamView({ kind: "month", month: cur }, today)).reps.find(r => r.rep_id === ids.repB)!;
    expect(row.target.by?.reduce((a, x) => a + x.units, 0)).toBeCloseTo(row.target.units ?? 0, 1);
  });
  it("every approved change of an annual target is a numbered version with its reason; a change without one is refused", async () => {
    const before = await T.targetVersions(year, ids.product);
    const dry = await T.setAnnual(owner(), { year, product_id: ids.product, basis: "amount", value: 14000, dry: true }, today);
    expect(dry).toMatchObject({ saved: false, needs_reason: true });
    await expect(T.setAnnual(owner(), { year, product_id: ids.product, basis: "amount", value: 14000 }, today)).rejects.toMatchObject({ status: 400 });
    await expect(T.setAnnual(owner(), { year, product_id: ids.product, basis: "amount", value: 14000, reason: "  ؟ " }, today)).rejects.toMatchObject({ status: 400 });
    expect(await T.targetVersions(year, ids.product)).toHaveLength(before.length);   // nothing was saved by the refusals
    const saved = await T.setAnnual(owner(), { year, product_id: ids.product, basis: "amount", value: 14000, reason: "رفع الهدف بعد عيادات جديدة" }, today);
    const after = await T.targetVersions(year, ids.product);
    expect(saved.version).toBe(before[0].version + 1);
    expect(after[0]).toMatchObject({ version: saved.version, reason: "رفع الهدف بعد عيادات جديدة", by: "T Owner", after: { basis: "amount", value: 14000 } });
    expect(after[0].before).toMatchObject(before[0].after!);
    expect(after.map(v => v.version)).toEqual([...after.map(v => v.version)].sort((a, b) => b - a));
    const view = await T.yearView(year, null, today);
    expect(view.products.find(p => p.id === ids.product)?.version?.version).toBe(saved.version);
    // the sales manager reads the versions and cannot make one
    await expect(T.setAnnual(manager(), { year, product_id: ids.product, basis: "amount", value: 1, reason: "محاولة المدير" }, today)).rejects.toMatchObject({ status: 403 });
  });
});
