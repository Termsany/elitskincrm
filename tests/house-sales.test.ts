import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());
vi.mock("@/lib/shared-key", () => ({ sharedKeyOk: () => true }));
const who = vi.hoisted(() => ({ user: null as { id: string; role: string; manager?: boolean } | null }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => who.user }));

/** The eliteSkin line on synthetic data, everything rolled back: two reps leave, a third stays. */
describe.skipIf(!TEST_DB.ok)("eliteSkin sales line", async () => {
  const H = await import("@/lib/house"), T = await import("@/lib/targets"), P = await import("@/lib/sales-pace"), S = await import("@/lib/system-pulse");
  const { riyadhToday } = await import("@/lib/fmt");
  const today = riyadhToday(), cur = today.slice(0, 7), past = T.addMonths(cur, -2), year = Number(cur.slice(0, 4));
  const id = {} as Record<"owner" | "a" | "b" | "stay" | "pa" | "pb" | "ps" | "line", string>;
  let c: pg.PoolClient;
  const one = async (sql: string, v: unknown[] = []) => (await c.query(sql, v)).rows[0];
  const by = async (rep: string | null, month: string) => Number((await one("SELECT COALESCE(sum(value),0) v FROM daftra_sales_v WHERE rep_id IS NOT DISTINCT FROM $1 AND month=$2::date", [rep, `${month}-01`])).v);
  const company = async () => Number((await one("SELECT COALESCE(sum(value),0) v FROM daftra_sales_v")).v);
  const snap = async () => {
    const [team, was, pace, pulse] = await Promise.all([T.teamView({ kind: "month", month: cur }, today), T.teamView({ kind: "month", month: past }, today), P.salesPace(today, null, { sources: false }), S.systemPulse(`${cur}-01`, today, null, today)]);
    return { team, was, pace, pulse };
  };
  const figures = (x: Awaited<ReturnType<typeof snap>>) => ({ now: x.team.total.sales.amount, nowT: x.team.total.target.amount, was: x.was.total.sales.amount, wasT: x.was.total.target.amount, company: x.team.company,
    pace: x.pace.team.actual, paceT: x.pace.team.target, days: x.pace.team.daily.reduce((s, v) => s + v, 0), pulse: x.pulse.cards.sales.value, pulseT: x.pulse.cards.sales.target });

  beforeAll(async () => {
    c = await openTx();
    await c.query("UPDATE products SET active=false, rep_id=NULL"); await c.query("DELETE FROM daftra_invoices");
    const user = async (n: string, role = "sales_rep") => (await one("INSERT INTO users(name,email,password_hash,role) VALUES($1,$3,'x',$2::user_role) RETURNING id", [n, role, `${n}@house.test`])).id as string;
    id.owner = await user("HS-owner", "admin"); id.a = await user("HS-a"); id.b = await user("HS-b"); id.stay = await user("HS-stay");
    id.line = (await one("SELECT id FROM users WHERE house")).id;
    const product = async (n: string, rep: string) => {
      const p = (await one("INSERT INTO products(name,rep_id) VALUES($1,$2) RETURNING id", [n, rep])).id as string;
      await c.query("INSERT INTO sales_targets(product_id,year,basis,value) SELECT $1,y,'amount',12000 FROM generate_series($2::int,$3::int) y", [p, year - 1, year]);
      return p;
    };
    id.pa = await product("HSALPHA", id.a); id.pb = await product("HSBETA", id.b); id.ps = await product("HSGAMMA", id.stay);
    let n = 99100000;
    for (const m of [past, cur]) for (const [item, net] of [["HSALPHA", 1000], ["HSBETA", 300], ["HSGAMMA", 700]] as const) {
      n++;
      await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,client_id,client_name,total,net,payment_status) VALUES($1::bigint,$4,$2::date,1,'عميل تجريبي',$3,$3,0)", [n, `${m}-01`, net, String(n)]);
      await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,unit_price,net) VALUES($1,1,$2,1,$3,$3)", [n, item, net]);
    }
    await c.query("SELECT daftra_freeze_sales_attrib()");
    await c.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,repeat('a',64),now()+interval '1 day')", [id.a]);
  });
  afterAll(closeTx);

  it("the preview says what will move and saves nothing", async () => {
    const p = await H.previewMove(id.a, id.owner);
    expect(p).toMatchObject({ name: "HS-a", active: true, house: "eliteSkin", products: ["HSALPHA"], total: 2000, month: 1000, since: past, company: 4000 });
    expect(await one("SELECT active, sales_to FROM users WHERE id=$1", [id.a])).toEqual({ active: true, sales_to: null });
    expect((await one("SELECT count(*)::int n FROM house_moves")).n).toBe(0);
  });

  it("moves both reps into one line, old and new months, and no total changes", async () => {
    const before = await snap();
    expect(before.team.reps.some(r => r.house)).toBe(false);
    await H.moveToHouse(id.a, id.owner); await H.moveToHouse(id.b, id.owner);
    const after = await snap();
    const { pulseT, ...now } = figures(after), { pulseT: pulseWas, ...was } = figures(before);
    expect(now).toEqual(was);
    // the report's prorated target is rounded per line before it is summed, so merging lines can move it by a riyal
    expect(Math.abs(pulseT - pulseWas)).toBeLessThanOrEqual(2);
    expect(await company()).toBe(4000);
    for (const m of [past, cur]) { expect(await by(id.line, m)).toBe(1300); expect(await by(id.a, m)).toBe(0); expect(await by(id.stay, m)).toBe(700); expect(await by(null, m)).toBe(0); }
    for (const t of [after.team, after.was]) {
      expect(t.former).toBe(0);
      expect(t.reps.at(-1)).toMatchObject({ house: true, name: "eliteSkin", products: ["HSALPHA", "HSBETA"] });
      expect(t.reps.at(-1)!.sales.amount).toBe(1300); expect(t.reps.at(-1)!.target.amount).toBe(2000);
      expect(t.reps.some(r => r.rep_id === id.a || r.rep_id === id.b)).toBe(false);
    }
    expect(after.pace.team.former_actual).toBe(0);
    expect(after.pulse.house).toMatchObject({ name: "eliteSkin", sales: 1300 });
    // the stored attribution and the accounts: stopped, signed out, nothing rewritten
    expect((await one("SELECT count(*)::int n FROM daftra_sales_attrib WHERE rep_id=ANY($1::uuid[])", [[id.a, id.b]])).n).toBe(2);
    expect((await one("SELECT count(*)::int n FROM sessions WHERE user_id=$1", [id.a])).n).toBe(0);
    await expect(H.moveToHouse(id.a, id.owner)).rejects.toMatchObject({ status: 409 });
  });

  it("the growth names, the annual sheet, the month close and the targets sent to «المالية» all say eliteSkin", async () => {
    const g = await (await import("@/lib/growth")).growthView(today);
    expect(JSON.stringify(g)).toContain('"eliteSkin"'); expect(JSON.stringify(g)).not.toContain("HS-a");
    const { getDetailedReportData } = await import("@/lib/report-data");
    const sheet = (await getDetailedReportData(new URLSearchParams({ reportType: "sales", year: String(year) }))).sales as Array<{ rep_name: string }>;
    expect(sheet.map(r => r.rep_name)).toContain("eliteSkin"); expect(sheet.some(r => r.rep_name === "HS-a")).toBe(false);
    const close = await (await import("@/lib/period-close")).monthFigures(past);
    expect(close.reps.find(r => r.name === "eliteSkin")).toMatchObject({ sales: 1300, target: 2000 });
    const { GET } = await import("@/app/api/shared/targets/route");
    const rows = (await (await GET(new Request(`http://x/?from=${past}&to=${cur}`))).json()).targets as Array<{ product_id: string; rep_id: string; rep_name: string }>;
    const mine = rows.filter(r => r.product_id === id.pa || r.product_id === id.pb);
    expect(mine.length).toBeGreaterThan(0); expect(mine.every(r => r.rep_id === id.line && r.rep_name === "eliteSkin")).toBe(true);
  });

  it("a product given to another rep starts with him and leaves the past months on the line", async () => {
    await T.setProductOwner({ id: id.owner, role: "admin" }, id.pb, id.stay);
    expect(await by(id.stay, cur)).toBe(1000); expect(await by(id.line, past)).toBe(1300);
    const t = await T.repTargets([id.line, id.stay], [past, cur]);
    expect(t.get(past)!.get(id.line)!.amount).toBe(2000); expect(t.get(cur)!.get(id.line)!.amount).toBe(1000); expect(t.get(cur)!.get(id.stay)!.amount).toBe(2000);
    await T.setProductOwner({ id: id.owner, role: "admin" }, id.pb, id.line);
    expect(await by(id.line, cur)).toBe(1300);
  });

  it("the line is not a person: no list, no sign-in, no change to it", async () => {
    const { repBoard } = await import("@/lib/rep-board");
    const rows = (await repBoard(today, { manager: false })).rows;
    expect(rows.some(r => r.id === id.line)).toBe(false);
    expect(rows.find(r => r.id === id.a)).toMatchObject({ active: false, moved: true });
    who.user = { id: id.owner, role: "admin" };
    const life = await import("@/app/api/admin/reps/[id]/lifecycle/route"), users = await import("@/app/api/admin/users/[id]/route"), edit = await import("@/app/api/admin/reps/[id]/route");
    const ctx = (x: string) => ({ params: Promise.resolve({ id: x }) }), req = (method: string, b: object) => new Request("http://x", { method, body: JSON.stringify(b) });
    expect((await life.PATCH(req("PATCH", { action: "reactivate" }), ctx(id.line))).status).toBe(404);
    expect((await life.POST(req("POST", { action: "preview" }), ctx(id.line))).status).toBe(404);
    expect((await edit.PATCH(req("PATCH", { name: "اسم آخر" }), ctx(id.line))).status).toBe(404);
    expect((await users.DELETE(req("DELETE", {}), ctx(id.line))).status).toBe(400);
    expect((await life.PATCH(req("PATCH", { action: "reactivate" }), ctx(id.a))).status).toBe(409);
    // a moved account is neither wiped nor deleted: the sales on the line are stored under it
    expect((await life.POST(req("POST", { action: "preview" }), ctx(id.a))).status).toBe(409);
    expect((await life.POST(req("POST", { action: "reset", enteredName: "HS-a", phrase: "تصفير", expectedCounts: {} }), ctx(id.a))).status).toBe(409);
    expect((await users.DELETE(req("DELETE", {}), ctx(id.a))).status).toBe(409);
    await c.query("SAVEPOINT s"); await expect(c.query("UPDATE users SET active=true WHERE house")).rejects.toThrow(/house_is_not_an_account/); await c.query("ROLLBACK TO SAVEPOINT s");
  });

  it("only the owner may move or undo", async () => {
    const r = await import("@/app/api/admin/reps/[id]/house/route"), ctx = { params: Promise.resolve({ id: id.stay }) };
    const post = (action: string) => r.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ action }) }), ctx);
    for (const u of [{ id: id.stay, role: "sales_rep" }, { id: id.owner, role: "admin", manager: true }]) {
      who.user = u;
      expect((await r.GET(new Request("http://x"), ctx)).status).toBe(403); expect((await post("move")).status).toBe(403); expect((await post("undo")).status).toBe(403);
    }
    who.user = { id: id.owner, role: "admin" };
    expect((await post("undo")).status).toBe(409); expect((await post("x")).status).toBe(400);
    // the owner's own account is not a rep: it can never be moved
    expect((await r.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ action: "move" }) }), { params: Promise.resolve({ id: id.owner }) })).status).toBe(404);
  });

  it("undo puts everything back, except a product given to someone else meanwhile", async () => {
    await T.setProductOwner({ id: id.owner, role: "admin" }, id.pb, id.stay);
    expect(await H.undoMove(id.a, id.owner)).toMatchObject({ products: 1, kept: 0, active: true });
    expect(await H.undoMove(id.b, id.owner)).toMatchObject({ products: 0, kept: 1, active: true });
    expect(await by(id.a, past)).toBe(1000); expect(await by(id.a, cur)).toBe(1000); expect(await by(id.b, past)).toBe(300); expect(await by(id.line, past)).toBe(0);
    const t = await T.repTargets([id.a, id.line], [past, cur]);
    for (const m of [past, cur]) { expect(t.get(m)!.get(id.a)!.amount).toBe(1000); expect(t.get(m)!.get(id.line)!.amount).toBe(0); }
    expect((await T.teamView({ kind: "month", month: cur }, today)).reps.some(r => r.house)).toBe(false);
    expect(await company()).toBe(4000);
  });

  it("a rep stopped before: his current sales, counted for nobody, come to the line; undo leaves him stopped", async () => {
    await c.query("UPDATE users SET active=false WHERE id=$1", [id.a]);
    expect(await by(null, cur)).toBe(1000);
    expect(await H.previewMove(id.a, id.owner)).toMatchObject({ active: false, total: 2000, month: 1000 });
    await H.moveToHouse(id.a, id.owner);
    expect(await by(null, cur)).toBe(0); expect(await by(id.line, cur)).toBe(1000);
    expect(await H.undoMove(id.a, id.owner)).toMatchObject({ active: false });
  });
});
