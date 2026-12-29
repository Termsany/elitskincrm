import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));
import { riyadhToday } from "@/lib/riyadh-day";
import { addDays } from "@/lib/fmt";
import { addMonths } from "@/lib/targets-core";
import { checkLines, firstWeek, missing, missingText, ofTarget, outlookOpen, planSent, prepMonth, prepSeason, remindDay, sumMoney } from "@/lib/month-prep-core";
import { needsOf, type NeedInput } from "@/lib/rep-home";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

describe("the rules", () => {
  it("prepares the next month, and keeps this one open for its first five days", () => {
    expect([prepMonth("2026-12-29"), prepMonth("2027-01-05"), prepMonth("2027-01-06")]).toEqual(["2027-01", "2027-01", "2027-02"]);
    expect([prepSeason("2026-12-19"), prepSeason("2026-12-20"), prepSeason("2027-01-05"), prepSeason("2027-01-06")]).toEqual([false, true, true, false]);
    expect([outlookOpen("2027-01", "2026-12-06"), outlookOpen("2026-12", "2026-12-06"), outlookOpen("2026-12", "2026-12-05"), outlookOpen("2027-01", "2026-12-05"), outlookOpen("2027-02", "2026-12-29")]).toEqual([true, false, true, true, false]);
  });
  it("the first week starts on the Sunday of the first work days", () => {
    expect(firstWeek("2027-01")).toBe("2027-01-03"); // Friday 1st
    expect(firstWeek("2026-12")).toBe("2026-11-29"); // Tuesday 1st: three work days left
    expect(firstWeek("2027-09")).toBe("2027-09-05"); // Wednesday 1st: two left, so the week after
    expect(firstWeek("2026-11")).toBe("2026-11-01"); // Sunday 1st
  });
  it("is ready with a sent outlook and a sent plan; no product, no outlook", () => {
    expect(missing({ products: 1, outlook: false, plan: "draft" })).toEqual(["outlook", "plan"]);
    expect(missing({ products: 0, outlook: false, plan: "pending" })).toEqual([]);
    expect(missing({ products: 1, outlook: true, plan: "needs_revision" })).toEqual(["plan"]);
    expect([planSent("approved"), planSent("none")]).toEqual([true, false]);
    expect(missingText(["outlook", "plan"])).toBe("توقع المبيعات وخطة الأسبوع الأول");
  });
  it("takes one number for each of his products; zero is an answer, an empty box is not", () => {
    const l = (product_id: string, value: unknown, basis = "units") => ({ product_id, basis, value });
    expect(checkLines([l("a", "0"), l("b", 12.345, "amount")], ["a", "b"])).toEqual([{ product_id: "a", basis: "units", value: 0 }, { product_id: "b", basis: "amount", value: 12.35 }]);
    for (const bad of [[l("a", 1)], [l("a", ""), l("b", 1)], [l("a", 1), l("c", 1)], [l("a", 1), l("a", 1)], [l("a", -1), l("b", 1)], [l("a", "x"), l("b", 1)], [l("a", 1, "kg"), l("b", 1)], [null], "x"])
      expect(typeof checkLines(bad, ["a", "b"])).toBe("string");
  });
  it("says when a sum is short of a product without a price", () => expect(sumMoney([{ amount: 10, units: 1 }, { amount: null, units: 5 }, null])).toEqual({ amount: 10, partial: true }));
  it("measures the outlook against the target only where a product has both", () => {
    const m = (amount: number | null) => ({ amount, units: null });
    expect(ofTarget([{ outlook: m(84), target: m(80) }, { outlook: m(52), target: null }, { outlook: null, target: m(100) }, { outlook: m(null), target: m(10) }])).toBe(105);
    expect(ofTarget([{ outlook: m(5), target: null }])).toBeNull();
  });
  it("reminds on the 25th, the 28th and the 1st only", () => expect(["2026-12-24", "2026-12-25", "2026-12-28", "2027-01-01", "2027-01-02"].map(remindDay)).toEqual([false, true, true, true, false]));
  it("the rep's home names the month and shows no figure", () => {
    const x: NeedInput = { weekday: 0, waiting: [], plan: [], tasks: { late: 0, today: 0, first: null }, followups: 0, custody: 0, request: null, coaching: null, lateA: 0, nextWeek: null };
    expect(needsOf(x)).toEqual([]);
    expect(needsOf({ ...x, outlook: "2027-01" })[0]).toMatchObject({ key: "outlook", label: "تجهيز يناير: لم ترسل توقعك", href: "/plans?tab=month" });
  });
});

describe.skipIf(!TEST_DB.ok)(`preparing a month${dbSkipNote}`, () => {
  let db: typeof import("@/lib/db"), lib: typeof import("@/lib/month-prep"), admin = ""; const reps: string[] = [], prods: string[] = [];
  const today = riyadhToday(), next = addMonths(today.slice(0, 7), 1), tag = `mp${Date.now()}`;
  const q = async <T = { id: string }>(s: string, v: unknown[] = []) => (await db.query(s, v)).rows as T[];
  const as = (id: string, role = "sales_rep", manager = false) => mocks.session.mockResolvedValue({ id, role, manager, name: "x", product_ids: [] });
  const route = () => import("@/app/api/plans/month/route");
  const get = async (qs = "") => { const r = await (await route()).GET(new Request(`http://x/api/plans/month${qs}`)); return { s: r.status, j: await r.json() }; };
  const post = async (b: unknown) => { const r = await (await route()).POST(new Request("http://x", { method: "POST", body: JSON.stringify(b) })); return { s: r.status, j: await r.json() }; };
  const line = (p: string, value: unknown, basis = "amount") => ({ product_id: p, basis, value });
  beforeAll(async () => {
    db = await import("@/lib/db"); lib = await import("@/lib/month-prep");
    const user = async (n: string, role: string) => (await q(`INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,'x',$3) RETURNING id::text id`, [`${tag} ${n}`, `${tag}-${n}@test.local`, role]))[0].id;
    admin = await user("admin", "admin"); reps.push(await user("a", "sales_rep"), await user("b", "sales_rep"));
    for (const [i, r] of [[1, reps[0]], [2, reps[0]], [3, reps[1]]] as const) prods.push((await q("INSERT INTO products(name,rep_id,active) VALUES($1,$2,true) RETURNING id::text id", [`${tag} p${i}`, r]))[0].id);
  });
  afterAll(async () => {
    await q("DELETE FROM task_notifications WHERE user_id = ANY($1::uuid[])", [reps]).catch(() => undefined);
    await q("DELETE FROM plans WHERE user_id = ANY($1::uuid[])", [reps]); await q("DELETE FROM month_outlooks WHERE rep_id = ANY($1::uuid[])", [reps]);
    await q("DELETE FROM products WHERE id = ANY($1::uuid[])", [prods]); await q("UPDATE users SET active=false WHERE id = ANY($1::uuid[])", [[admin, ...reps]]);
  });

  it("the rep gets his own page and products only; the team's page is the admin's", async () => {
    as(reps[0]); const mine = await get(`?month=${next}`);
    expect(mine.j.reps.map((r: { id: string }) => r.id)).toEqual([reps[0]]);
    expect(mine.j.reps[0].lines.map((l: { id: string }) => l.id).sort()).toEqual(prods.slice(0, 2).sort());
    expect(mine.j.reps[0]).toMatchObject({ plan: "none", sent_at: null, missing: ["outlook", "plan"] });
    as(admin, "admin"); const team = await get(`?month=${next}`);
    expect(team.j.reps.map((r: { id: string }) => r.id)).toEqual(expect.arrayContaining(reps));
    as(admin, "admin", true); expect((await get("?brief=1")).j).not.toHaveProperty("lines");
    mocks.session.mockResolvedValue(null); expect((await get()).s).toBe(401); expect((await post({})).s).toBe(401);
  });
  it("saves all his products together and refuses another rep's product, a missing one, a closed month and the admin", async () => {
    as(reps[0]);
    expect((await post({ month: next, lines: [line(prods[0], 100)] })).s).toBe(400);
    expect((await post({ month: next, lines: [line(prods[0], 100), line(prods[2], 5)] })).s).toBe(400);
    expect((await post({ month: addMonths(next, 1), lines: [line(prods[0], 1), line(prods[1], 1)] })).s).toBe(409);
    expect((await post({ month: addMonths(next, -2), lines: [line(prods[0], 1), line(prods[1], 1)] })).s).toBe(409);
    expect(await q("SELECT 1 FROM month_outlooks WHERE rep_id=$1", [reps[0]])).toHaveLength(0);
    expect((await post({ month: next, note: " ملاحظة ", lines: [line(prods[0], 100), line(prods[1], "7", "units")] })).s).toBe(200);
    expect((await post({ month: next, note: "معدلة", lines: [line(prods[0], 150), line(prods[1], 7, "units")] })).s).toBe(200);
    const me = (await get(`?month=${next}`)).j.reps[0];
    expect(me).toMatchObject({ note: "معدلة", missing: ["plan"], totals: { outlook: { amount: 150, partial: true } } });
    expect(await q("SELECT 1 FROM audit_logs WHERE entity='month_outlook' AND actor_id=$1", [reps[0]])).toHaveLength(2);
    as(admin, "admin"); expect((await post({ month: next, lines: [] })).s).toBe(403);
  });
  it("a sent plan of the first week makes him ready; a draft or a returned one does not", async () => {
    const ws = firstWeek(next); as(reps[0]);
    const id = (await q("INSERT INTO plans(user_id,period,period_start,period_end,status) VALUES($1,'weekly',$2,$3,'draft') RETURNING id::text id", [reps[0], ws, addDays(ws, 6)]))[0].id;
    for (const [s, left] of [["draft", ["plan"]], ["needs_revision", ["plan"]], ["rejected", ["plan"]], ["pending", []], ["approved", []]] as const) {
      await q("UPDATE plans SET status=$2::plan_status WHERE id=$1", [id, s]);
      expect((await get(`?month=${next}`)).j.reps[0].missing).toEqual(left);
    }
  });
  it("the home asks only in season and only while a product has no outlook", async () => {
    const day = `${addMonths(next, -1)}-25`;
    expect(await lib.outlookMissing(reps[0], day)).toBeNull();
    expect(await lib.outlookMissing(reps[1], day)).toBe(next);
    expect(await lib.outlookMissing(reps[1], `${addMonths(next, -1)}-15`)).toBeNull();
  });
  it("reminds the rep who is not ready, once while it is unread, and nobody outside the days", async () => {
    const n = async (r: string) => (await q("SELECT 1 FROM task_notifications WHERE user_id=$1 AND kind='month_prep'", [r])).length, m = addMonths(next, -1);
    expect(await lib.remindPrepOnDay(`${m}-24`)).toBe(0); expect(await n(reps[1])).toBe(0);
    await lib.remindPrepOnDay(`${m}-25`); await lib.remindPrepOnDay(`${m}-28`);
    expect([await n(reps[0]), await n(reps[1])]).toEqual([0, 1]);
  });
});
