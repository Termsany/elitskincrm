import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import pg from "pg";
import * as core from "@/lib/targets-core";
import { planYear, type Typed, type YearPlan } from "@/lib/targets-core";

/**
 * Regression tests for the target split and the annual target:
 *  1. the automatic split is in whole halalas and adds up to the annual target on every screen and in the export;
 *  2. deleting or lowering an annual target never leaves a second, disagreeing distribution behind.
 */
const cents = (v: number | null) => Math.round((v ?? 0) * 100);
const sumCents = (xs: Array<number | null>) => xs.reduce<number>((s, v) => s + cents(v), 0);
// fields added by the fix; read loosely so the same file runs against the code before it
type Plan = YearPlan & { unallocated?: number; unpriced?: boolean };
const splitEven = (core as unknown as { splitEven?: (total: number, n: number) => number[] }).splitEven;

/* ───────────── 1. whole halalas (pure) ───────────── */

describe("the automatic split is in whole halalas", () => {
  it("1,000 over 12 months is four months of 83.34 and eight of 83.33, never 12 × 83.33 = 999.96", () => {
    const p = planYear(2031, { basis: "amount", value: 1000 }, new Map(), 250);
    const exported = p.months.map(c => Math.round((c.amount ?? 0) * 100) / 100); // what /api/shared/targets sends
    expect(sumCents(exported)).toBe(100000);
    expect(p.months.map(c => c.amount)).toEqual([83.34, 83.34, 83.34, 83.34, 83.33, 83.33, 83.33, 83.33, 83.33, 83.33, 83.33, 83.33]);
    expect(p.months.every(c => c.auto)).toBe(true);
  });
  it("typed months are kept as typed; only the empty months share what is left, to the halala", () => {
    const typed = new Map<string, Typed>([["2031-03", { basis: "amount", value: 0.01 }], ["2031-07", { basis: "amount", value: 250.5 }]]);
    const p = planYear(2031, { basis: "amount", value: 1000 }, typed, 100);
    expect(p.months[2]).toMatchObject({ amount: 0.01, auto: false });
    expect(p.months[6]).toMatchObject({ amount: 250.5, auto: false });
    // 749.49 over 10 months: nine of 74.95 and one of 74.94
    expect(p.months.filter(c => c.auto).map(c => c.amount)).toEqual([74.95, 74.95, 74.95, 74.95, 74.95, 74.95, 74.95, 74.95, 74.95, 74.94]);
    expect(sumCents(p.months.map(c => c.amount))).toBe(100000);
  });
  it("on a units basis the units add up to the annual units, and the money to the annual money", () => {
    const p = planYear(2031, { basis: "units", value: 100 }, new Map(), 250);
    expect(sumCents(p.months.map(c => c.units))).toBe(10000);
    expect(p.months.map(c => c.units)).toEqual([8.34, 8.34, 8.34, 8.34, 8.33, 8.33, 8.33, 8.33, 8.33, 8.33, 8.33, 8.33]);
    expect(sumCents(p.months.map(c => c.amount))).toBe(2500000);
    for (const c of p.months) expect(Math.abs((c.amount ?? 0) - 25000 / 12)).toBeLessThanOrEqual(0.01);
  });
  it("a units target without a Daftra price has no money side and says so — it is not a zero target", () => {
    const p: Plan = planYear(2031, { basis: "units", value: 12 }, new Map(), null);
    expect(p.months.every(c => c.amount === null && c.units === 1)).toBe(true);
    expect(p.unpriced).toBe(true);
    expect((planYear(2031, { basis: "amount", value: 1200 }, new Map(), null) as Plan).unpriced).toBe(false);
    // a typed month in units that cannot be converted is flagged too, instead of counting as zero in silence
    expect((planYear(2031, { basis: "amount", value: 1200 }, new Map([["2031-02", { basis: "units", value: 3 } as Typed]]), null) as Plan).unpriced).toBe(true);
  });
  it("splitEven: whole hundredths, the first parts take the extra, the parts add up", () => {
    expect(splitEven).toBeTypeOf("function");
    expect(splitEven!(1000, 12).slice(0, 5)).toEqual([83.34, 83.34, 83.34, 83.34, 83.33]);
    expect(splitEven!(0.05, 3)).toEqual([0.02, 0.02, 0.01]);
    expect(splitEven!(10, 0)).toEqual([]);
    for (const [t, n] of [[2000, 12], [999.99, 7], [1, 11], [123456.78, 9]] as const) expect(sumCents(splitEven!(t, n))).toBe(Math.round(t * 100));
  });
});

/* ───────────── 2. the annual target and its split (pure) ───────────── */

describe("an annual target and the months under it", () => {
  it("why a delete must take the months with it: with no annual target a typed month of 1,000 is still a target the export sends", () => {
    const p = planYear(2031, null, new Map([["2031-04", { basis: "amount", value: 1000 } as Typed]]), 100);
    expect(p.annual).toBeNull();
    expect(p.months[3]).toMatchObject({ amount: 1000, auto: false });
    // the shared route sends every month with a non-zero amount
    expect(p.months.filter(c => c.amount).map(c => c.month)).toEqual(["2031-04"]);
  });
  it("12 typed months that add up to less than the annual target: the rest is named, no month carries it", () => {
    const typed = new Map<string, Typed>(core.monthsOf(2031).map((m, i) => [m, { basis: "amount", value: i === 11 ? 0 : 1000 }]));
    const p: Plan = planYear(2031, { basis: "amount", value: 12000 }, typed, 100);
    expect(p.remainder).toBe(1000);
    expect(p.months.some(c => c.auto)).toBe(false);
    expect(sumCents(p.months.map(c => c.amount))).toBe(1100000);
    expect(p.unallocated).toBe(1000);
    // with an empty month the remainder is not "unallocated": that month takes it
    typed.delete("2031-12");
    expect((planYear(2031, { basis: "amount", value: 12000 }, typed, 100) as Plan).unallocated).toBe(0);
  });
});

/* ───────────── against PostgreSQL: one connection, everything rolled back ───────────── */

const h = vi.hoisted(() => ({ c: null as pg.PoolClient | null }));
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

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM sales_targets LIMIT 0").then(() => true, () => false) : false;

describe.skipIf(!reachable)("targets against PostgreSQL (rolled back)", async () => {
  const T = await import("@/lib/targets");
  const route = await import("@/app/api/shared/targets/route");
  const YEAR = 2031, TODAY = "2031-06-15";
  const ids = {} as Record<"owner" | "repA" | "priced" | "unpriced" | "c1" | "c2", string>;
  const owner = () => ({ id: ids.owner, role: "admin" }), repA = () => ({ id: ids.repA, role: "sales_rep" });
  const rows = async (sql: string, v: unknown[] = []) => (await h.c!.query(sql, v)).rows;
  /** What «المالية» receives for one product: [month, target] pairs from /api/shared/targets. */
  const exported = async (product: string) => {
    process.env.SHARED_API_KEY = "test-shared-key";
    const res = await route.GET(new Request(`http://localhost/api/shared/targets?from=${YEAR}-01&to=${YEAR}-12`, { headers: { "x-api-key": "test-shared-key" } }));
    expect(res.status).toBe(200);
    const body = await res.json() as { targets: Array<{ month: string; product_id: string; rep_name: string | null; target: number }> };
    return body.targets.filter(t => t.product_id === product);
  };
  /** Runs one test's writes inside a savepoint so the tests do not depend on each other. */
  const isolated = (fn: () => Promise<void>) => async () => {
    await h.c!.query("SAVEPOINT one_test");
    try { await fn(); } finally { await h.c!.query("ROLLBACK TO SAVEPOINT one_test"); }
  };
  const setAnnual = (b: Record<string, unknown>) => T.setAnnual(owner(), { year: YEAR, product_id: ids.priced, reason: "سبب للاختبار", ...b } as Parameters<typeof T.setAnnual>[1], TODAY) as Promise<Record<string, unknown>>;
  const month = (m: string, value: number | null) => T.setMonths(owner(), { year: YEAR, product_id: ids.priced, months: [{ month: m, basis: "amount", value }] }, TODAY);
  const clinics = (m: string, list: Array<[string, number]>) => T.setClinics(owner(), { month: m, product_id: ids.priced, rows: list.map(([clinic_id, value]) => ({ clinic_id, basis: "amount", value })) }, TODAY);

  beforeAll(async () => {
    h.c = await db!.connect();
    const q = (s: string, v: unknown[] = []) => h.c!.query(s, v).then(r => r.rows[0]?.id as string);
    await h.c.query("BEGIN");
    ids.owner = await q("INSERT INTO users(name,email,password_hash,role) VALUES('H Owner','h-owner@test.local','x','admin') RETURNING id");
    ids.repA = await q("INSERT INTO users(name,email,password_hash,role) VALUES('H Rep A','h-repa@test.local','x','sales_rep') RETURNING id");
    await h.c.query("INSERT INTO daftra_products(id,name,list_price) VALUES(990101,'ZZH Priced 30ml',250)");
    ids.priced = await q("INSERT INTO products(name,daftra_product_id,rep_id) VALUES('ZZH-PRICED',990101,$1) RETURNING id", [ids.repA]);
    ids.unpriced = await q("INSERT INTO products(name,rep_id) VALUES('ZZH-UNPRICED',$1) RETURNING id", [ids.repA]);
    ids.c1 = await q("INSERT INTO clinics(name,city) VALUES('ZZH Clinic One','Riyadh') RETURNING id");
    ids.c2 = await q("INSERT INTO clinics(name,city) VALUES('ZZH Clinic Two','Jeddah') RETURNING id");
  });
  afterAll(async () => { await h.c?.query("ROLLBACK"); h.c?.release(); await db?.end(); });

  it("1,000 a year: the export, the rep's screen and the owner's screen all add up to 1,000.00", isolated(async () => {
    await setAnnual({ basis: "amount", value: 1000 });
    const out = await exported(ids.priced);
    expect(out).toHaveLength(12);
    expect(sumCents(out.map(t => t.target))).toBe(100000);
    expect(out.filter(t => t.target === 83.34)).toHaveLength(4);
    expect(out.filter(t => t.target === 83.33)).toHaveLength(8);
    // «المالية» sums the months by rep name (commission-data repTargets)
    const byRep = new Map<string, number>();
    for (const t of out) byRep.set(t.rep_name ?? "", (byRep.get(t.rep_name ?? "") ?? 0) + cents(t.target));
    expect(byRep.get("H Rep A")).toBe(100000);
    // the rep's year (/sales «توزيع الهدف») and the owner's month targets per rep show the same months
    const year = (await T.yearView(YEAR, ids.repA, TODAY)).products.find(p => p.id === ids.priced)!;
    expect(year.months.map(c => c.amount)).toEqual(out.map(t => t.target));
    const admin = await T.repTargets([ids.repA], core.monthsOf(YEAR));
    expect(core.monthsOf(YEAR).map(m => admin.get(m)!.get(ids.repA)!.amount)).toEqual(out.map(t => t.target));
  }));

  it("the rep's past months are written down at their exact share and stay there when he re-splits the months ahead", isolated(async () => {
    await setAnnual({ basis: "amount", value: 1000 });
    await T.setMonths(repA(), { year: YEAR, product_id: ids.priced, months: [{ month: "2031-08", basis: "amount", value: 300 }] }, TODAY);
    const frozen = await rows("SELECT to_char(month,'YYYY-MM') m, value::float8 v FROM sales_target_months WHERE product_id=$1 AND month < '2031-06-01' ORDER BY month", [ids.priced]);
    expect(frozen.map(r => r.v)).toEqual([83.34, 83.34, 83.34, 83.34, 83.33]);
    const out = await exported(ids.priced);
    expect(out.slice(0, 5).map(t => t.target)).toEqual([83.34, 83.34, 83.34, 83.34, 83.33]);
    expect(out.find(t => t.month === "2031-08")!.target).toBe(300);
    expect(sumCents(out.map(t => t.target))).toBe(100000);
  }));

  it("a units target without a Daftra price is reported as «بلا سعر», not exported as nothing in silence", isolated(async () => {
    await T.setAnnual(owner(), { year: YEAR, product_id: ids.unpriced, basis: "units", value: 12 }, TODAY);
    expect(await exported(ids.unpriced)).toEqual([]); // no money to send — so the gap has to be named:
    const missing = (await T.unpricedTargets(`${YEAR}-01`, `${YEAR}-12`)).filter(x => x.product_id === ids.unpriced);
    expect(missing).toHaveLength(12);
    expect(missing[0]).toMatchObject({ month: "2031-01", product_name: "ZZH-UNPRICED", rep_name: "H Rep A", units: 1 });
    const follow = await T.followView(ids.repA, { kind: "month", month: "2031-06" }, TODAY);
    expect(follow.unpriced).toEqual(["ZZH-UNPRICED"]);
    const team = await T.teamView({ kind: "month", month: "2031-06" }, TODAY);
    expect(team.reps.find(r => r.rep_id === ids.repA)!.split.missing).toContain("ZZH-UNPRICED: بلا سعر في دفترة");
    const goals = await T.repMonthGoals("2031-06", TODAY);
    expect(goals.reps.find(r => r.rep_id === ids.repA)!.unpriced).toEqual(["ZZH-UNPRICED"]);
  }));

  it("an empty value or a zero is not a delete: the target and its months stay", isolated(async () => {
    await setAnnual({ basis: "amount", value: 12000 });
    await month("2031-04", 1000);
    for (const value of ["", null, 0, undefined]) await expect(setAnnual({ basis: "amount", value })).rejects.toMatchObject({ status: 400 });
    expect(await rows("SELECT value::float8 v FROM sales_targets WHERE year=$1 AND product_id=$2", [YEAR, ids.priced])).toEqual([{ v: 12000 }]);
    expect(sumCents((await exported(ids.priced)).map(t => t.target))).toBe(1200000);
  }));

  it("an explicit delete shows its effect first, then leaves no month exporting a deleted target, and keeps the history", isolated(async () => {
    await setAnnual({ basis: "amount", value: 12000 });
    await month("2031-04", 1000);
    await clinics("2031-04", [[ids.c1, 600], [ids.c2, 400]]);
    // the preview: nothing saved
    const dry = await setAnnual({ delete: true, dry: true });
    expect(dry).toMatchObject({ action: "delete", saved: false, blocked: null, annual_before: { basis: "amount", value: 12000 }, annual_after: null, clinics_cleared: [{ month: "2031-04", clinics: 2 }] });
    const months = dry.months as Array<{ month: string; before: number; after: number; now: string; past: boolean }>;
    expect(months).toHaveLength(12);
    expect(months.find(m => m.month === "2031-04")).toMatchObject({ before: 1000, after: 0, was: "typed", now: "none", past: true });
    expect(months.find(m => m.month === "2031-09")).toMatchObject({ before: 1000, after: 0, was: "auto", now: "none", past: false });
    expect(sumCents((await exported(ids.priced)).map(t => t.target))).toBe(1200000);
    // the delete itself
    expect(await setAnnual({ delete: true })).toMatchObject({ action: "delete", saved: true });
    expect(await exported(ids.priced)).toEqual([]);
    expect(await rows("SELECT 1 FROM sales_target_months WHERE product_id=$1", [ids.priced])).toEqual([]);
    expect(await rows("SELECT 1 FROM sales_target_clinics WHERE product_id=$1", [ids.priced])).toEqual([]);
    // what was there is kept, in full
    const hist = await rows("SELECT action, before, after FROM sales_target_changes WHERE product_id=$1 ORDER BY changed_at, action DESC", [ids.priced]);
    const del = hist.find(x => x.action === "delete_annual")!;
    expect(del.before.annual).toEqual({ basis: "amount", value: 12000 });
    expect(del.before.months).toEqual([{ month: "2031-04", basis: "amount", value: 1000 }]);
    expect(del.before.clinics.map((x: { value: number }) => x.value).sort()).toEqual([400, 600]);
    expect(del.after).toEqual({ annual: null, months: [], clinics: [] });
    // nothing left to delete
    await expect(setAnnual({ delete: true })).rejects.toMatchObject({ status: 404 });
  }));

  it("a target lowered under the typed months is refused, with the figures, and nothing changes", isolated(async () => {
    await setAnnual({ basis: "amount", value: 12000 });
    await month("2031-04", 5000); await month("2031-05", 4000);
    const dry = await setAnnual({ basis: "amount", value: 8000, dry: true });
    expect(dry.blocked).toMatch("أقل من مجموع الشهور المحددة");
    expect(dry.blocked).toMatch("1,000");
    await expect(setAnnual({ basis: "amount", value: 8000 })).rejects.toMatchObject({ status: 409 });
    expect(await rows("SELECT value::float8 v FROM sales_targets WHERE year=$1 AND product_id=$2", [YEAR, ids.priced])).toEqual([{ v: 12000 }]);
    // exactly the typed months is fine: the automatic months go to zero and the year still adds up
    expect(await setAnnual({ basis: "amount", value: 9000 })).toMatchObject({ saved: true, typed_sum: 9000, unallocated: 0 });
    expect(sumCents((await exported(ids.priced)).map(t => t.target))).toBe(900000);
  }));

  it("a lowered target lists the automatic months it moves and stops at a month whose clinics no longer fit", isolated(async () => {
    await setAnnual({ basis: "amount", value: 12000 });
    await month("2031-04", 1000);
    await clinics("2031-09", [[ids.c1, 700], [ids.c2, 300]]); // September is automatic: 1,000
    const dry = await setAnnual({ basis: "amount", value: 6500, dry: true });
    const months = dry.months as Array<{ month: string; before: number; after: number; was: string; past: boolean }>;
    expect(months.map(m => m.month)).not.toContain("2031-04"); // typed: kept
    expect(months).toHaveLength(11);
    expect(months.every(m => m.was === "auto" && m.before === 1000 && m.after === 500)).toBe(true);
    expect(months.filter(m => m.past).map(m => m.month)).toEqual(["2031-01", "2031-02", "2031-03", "2031-05"]);
    expect(dry.clinics_over).toEqual([{ month: "2031-09", split: 1000, limit: 500 }]);
    expect(dry.blocked).toMatch("توزيع العيادات");
    await expect(setAnnual({ basis: "amount", value: 6500 })).rejects.toMatchObject({ status: 409 });
    // once the clinics fit the new month, the same change is saved
    await clinics("2031-09", [[ids.c1, 500]]);
    expect(await setAnnual({ basis: "amount", value: 6500 })).toMatchObject({ saved: true, blocked: null, clinics_over: [] });
    expect(sumCents((await exported(ids.priced)).map(t => t.target))).toBe(650000);
    expect((await rows("SELECT action FROM sales_target_changes WHERE product_id=$1", [ids.priced])).map(x => x.action)).toEqual(["set_annual", "set_annual"]);
  }));

  it("lowering a month re-checks its clinics, and so does squeezing an automatic month by raising another", isolated(async () => {
    await setAnnual({ basis: "amount", value: 12000 });
    await month("2031-07", 1000);
    await clinics("2031-07", [[ids.c1, 900]]);
    await clinics("2031-10", [[ids.c2, 1000]]); // October is automatic: 1,000
    await expect(month("2031-07", 800)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("2031-07") });
    // July up to 2,100 leaves 9,900 for the 11 automatic months: 900 each, under October's clinics
    await expect(month("2031-07", 2100)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("2031-10") });
    expect(await rows("SELECT value::float8 v FROM sales_target_months WHERE product_id=$1 AND month='2031-07-01'", [ids.priced])).toEqual([{ v: 1000 }]);
    // a month that still covers its clinics is saved, and the automatic months that moved are returned
    const ok = await month("2031-07", 950) as { auto_changed?: Array<{ month: string; before: number; after: number }> };
    expect(ok.auto_changed).toHaveLength(11);
    expect(ok.auto_changed![0]).toMatchObject({ month: "2031-01", before: 1000 });
    expect(sumCents((await exported(ids.priced)).map(t => t.target))).toBe(1200000);
  }));

  it("the owner's month target for a rep is checked against the clinics too: shown in the preview, refused on save", isolated(async () => {
    await setAnnual({ basis: "amount", value: 12000 });
    await clinics("2031-06", [[ids.c1, 900]]);
    const set = (amount: number, dry: boolean) => T.setRepMonth(owner(), { rep_id: ids.repA, month: "2031-06", amount, dry }, TODAY);
    const dry = await set(600, true);
    expect((dry.changes.find(c => c.product_id === ids.priced) as { clinics_over?: unknown }).clinics_over).toEqual([{ month: "2031-06", split: 900, limit: 600 }]);
    await expect(set(600, false)).rejects.toMatchObject({ status: 409 });
    expect((await set(950, false)).saved).toBe(true);
  }));
});
