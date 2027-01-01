import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";
import { homeTree } from "@/lib/home-tree";
import { productsView, teamView } from "@/lib/targets";
import { buildTrees, done, explain, findIn, monthTarget, nodeAt, notYet, onPlan, plan, ratio, treeTitle, type Lens, type TreeData } from "@/lib/home-tree-core";
import type { Order } from "@/lib/orders-core";

const nb = (s: string) => s.replace(/\u00a0/g, " ");
// ten working days, four gone by; هند is away on the last day
const pad = (a: number[]) => [...a, ...Array.from({ length: 10 - a.length }, () => 0)];
const D: TreeData = { today: "2027-01-06", month: "2027-01", days: ["03", "04", "05", "06", "07", "10", "11", "12", "13", "14"].map(d => `2027-01-${d}`), td: 3, former: pad([]), noRep: 0,
  reps: [
    { id: "h", name: "هند", house: false, off: [9], products: [{ id: "d", name: "Dermomine", target: 90_000, a: pad([10_000, 0, 20_000, 10_000]) }], visits: { open: 1, outside: 2, cls: [{ cls: "A", plan: pad([2, 2, 2, 2, 2]), done: pad([2, 1, 2, 0, 1]) }] }, classA: { total: 9, a: pad([2, 1]) } },
    { id: "i", name: "إسلام", house: false, off: [], products: [{ id: "a", name: "ARCHE", target: 100_000, a: pad([5_000, 5_000, 5_000, 5_000]) }, { id: "g", name: "GRO", target: 0, a: pad([2_000]) }], visits: { open: 0, outside: 0, cls: [] }, classA: null }],
  products: [{ id: "d", name: "Dermomine", rep: "هند", target: 90_000, a: pad([10_000, 0, 20_000, 10_000]), clinics: [{ id: "c", name: "عيادة", a: pad([10_000, 0, 20_000, 10_000]) }] }, { id: "a", name: "ARCHE", rep: "إسلام", target: 100_000, a: pad([5_000, 5_000, 5_000, 5_000]), clinics: [] }] };
const order = (stage: Order["stage"], rep: string, late = 0) => ({ stage, rep_id: rep, rep, late }) as Order;
const now: Lens = { m: null, f: false, td: 3 }, end: Lens = { ...now, f: true };

describe("the home's tree", () => {
  const T = buildTrees(D, [order("manager", "h", 5), order("manager", "i"), order("print", "h"), order("done", "h", 9)]);
  it("adds the branches up, and spreads a target over the days he is at work", () => {
    const h = nodeAt(T.team, "h"), i = nodeAt(T.team, "i");
    expect([done(h, now), plan(h, now), h.pm[9]]).toEqual([40_000, 40_000, 0]);
    expect([done(i, now), plan(i, now)]).toEqual([22_000, 40_000]);
    expect([done(T.team, now), plan(T.team, now), monthTarget(T.team)]).toEqual([62_000, 80_000, 190_000]);
    expect(done(T.prods, now)).toBe(60_000);
  });
  it("ends the month at the average so far, and moves only the days to come with the slider", () => {
    expect(done(nodeAt(T.team, "h"), end)).toBe(90_000); expect(done(nodeAt(T.team, "i"), end)).toBe(55_000);
    expect(done(nodeAt(buildTrees(D, [], 1.4).team, "h"), end)).toBe(40_000 + 5 * 14_000);
  });
  it("does not call today's open visits late, nor count a visit answered before its day", () => {
    const v = nodeAt(T.visits, "h");
    expect([done(v, now), plan(v, now)]).toEqual([5, 7]); expect(nb(explain(v, now))).toContain("وخارج الخطة: زيارتان");
    expect(done(nodeAt(T.team, "h/visits"), end)).toBe(5); // no forecast for visits
    expect(ratio(nodeAt(T.visits, "i"), now)).toBeNull();
  });
  it("reads one day, and a day that has not come", () => {
    const h = nodeAt(T.team, "h");
    expect([done(h, { ...now, m: 2 }), plan(h, { ...now, m: 2 })]).toEqual([20_000, 10_000]);
    expect(notYet(h, { ...now, m: 6 })).toBe(true); expect(notYet(h, { ...end, m: 6 })).toBe(false); expect(done(h, { ...end, m: 6 })).toBe(10_000);
  });
  it("counts the open orders, late against on time, by stage and rep", () => {
    expect(T.orders.now).toEqual([2, 3]); expect(T.orders.kids.map(k => k.now![1])).toEqual([0, 2, 0, 1, 0]);
    expect(treeTitle(T.orders, now, "")).toBe("أوردر واحد متأخر من 3"); expect(explain(T.orders, now)).toContain("عند: المدير");
  });
  it("says it in words: behind, on plan, no target, and before the first working day", () => {
    expect(nb(treeTitle(T.team, now, ""))).toBe("مبيعات الفريق متأخرة عن الخطة بـ 18 ألف ريال"); expect(nb(treeTitle(T.team, end, ""))).toBe("مبيعات الفريق تقل عن هدف الشهر بـ 45 ألف ريال");
    expect(onPlan(nodeAt(T.team, "h"), now)).toBe(true); expect(nb(explain(nodeAt(T.team, "i"), now))).toContain("الوصول للهدف يحتاج 13 ألف كل يوم عمل");
    expect(explain(nodeAt(T.team, "i/g"), now)).toContain("ولا هدف مسجل");
    const fresh = buildTrees({ ...D, td: -1, reps: [{ ...D.reps[0], off: [], products: [{ ...D.reps[0].products[0], a: pad([]) }] }] }, []).team, before = { ...now, td: -1 };
    expect(ratio(fresh, before)).toBeNull(); expect(nb(treeTitle(fresh, before, "الأحد"))).toBe("هدف الشهر 90 ألف ريال، وأول يوم عمل الأحد");
  });
  it("finds a name in any view, and falls back to the company when a chosen one is gone", () => {
    expect(findIn(T, "arche").map(h => `${h.t}:${h.path}`)).toEqual(["team:i", "team:i/a", "prods:a"]); expect(nodeAt(T.team, "gone/x")).toBe(T.team);
  });
});

describe.skipIf(!TEST_DB.ok)(`the tree's figures are those of /sales${dbSkipNote}`, () => {
  beforeAll(async () => {
    const c = await openTx(), one = async (q: string, v: unknown[] = []) => (await c.query(q, v)).rows[0].id as string;
    const rep = await one("INSERT INTO users(name,email,password_hash,role,active) VALUES('HT هند','ht-h@test.local','x','sales_rep',true) RETURNING id"), gone = await one("INSERT INTO users(name,email,password_hash,role,active) VALUES('HT سابق','ht-g@test.local','x','sales_rep',false) RETURNING id");
    const p = await one("INSERT INTO products(name, active, rep_id) VALUES('HTPRODUCT', true, $1) RETURNING id", [rep]); await one("INSERT INTO products(name, active, rep_id) VALUES('HTORPHAN', true, NULL) RETURNING id"); void gone;
    await c.query("INSERT INTO sales_targets(product_id, year, basis, value) VALUES($1, 2031, 'amount', 1200000)", [p]);
    // 2031-01-03 is a Friday, 2031-01-05 the first Sunday after it, 2031-01-10 a Friday
    for (const [i, day, item, net] of [[1, "2031-01-01", "HTPRODUCT 50ml", 1000], [2, "2031-01-03", "HTPRODUCT 50ml", 700], [3, "2031-01-05", "HTPRODUCT 50ml", 2000], [4, "2031-01-10", "HTPRODUCT 50ml", 500.25], [5, "2031-01-06", "HTORPHAN", 300], [6, "2031-01-20", "HTPRODUCT 50ml", 9999]] as const) {
      await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,payment_status,net,tax,total,paid,unpaid,refund,modified) VALUES($1,$2,$3,10,$4,$5,1,$6,0,$6,$6,0,0,'')", [996000 + i, `HT${i}`, day, 906000 + i, `HT عيادة ${i}`, net]);
      await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,unit_price,net,tax) VALUES($1,1,$2,1,$3,$3,0)", [996000 + i, item, net]);
    }
  });
  afterAll(closeTx);
  it.each(["2031-01-01", "2031-01-12"])("on %s: sales, due, month end and products", async today => {
    const d = await homeTree(today), T = buildTrees(d, []), l: Lens = { m: null, f: false, td: d.td }, period = { kind: "month", month: "2031-01" } as const;
    const [team, prods] = [await teamView(period, today), await productsView(period, today)];
    expect(done(T.team, l)).toBeCloseTo(team.total.sales.amount!, 1); expect(plan(T.team, l)).toBeCloseTo(team.total.due.amount!, 0); expect(monthTarget(T.team)).toBeCloseTo(team.total.target.amount!, 0);
    for (const r of team.reps) { const n = T.team.kids.find(k => k.id === r.rep_id)!; expect(done(n, l)).toBeCloseTo(r.sales.amount!, 1); if (r.projected) expect(done(n, { ...l, f: true })).toBeCloseTo(r.projected.amount!, 0); }
    expect(done(T.prods, l)).toBeCloseTo(prods.products.reduce((s, x) => s + (x.sales.amount ?? 0), 0), 1);
  });
  it("puts Friday's sales on the Thursday before, and keeps the sales with no rep apart", async () => {
    const d = await homeTree("2031-01-12"), p = d.products.find(x => x.name === "HTPRODUCT")!, at = (day: string) => p.a[d.days.indexOf(day)];
    expect([at("2031-01-01"), at("2031-01-02"), at("2031-01-05"), at("2031-01-09")]).toEqual([1000, 700, 2000, 500.25]); expect(d.noRep).toBe(300);
  });
});
