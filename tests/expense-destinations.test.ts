import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));
import { type Category, parseExpense } from "@/lib/expenses";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

const D = "11111111-1111-4111-8111-111111111111", OFF = "22222222-2222-4222-8222-222222222222", CAT = "33333333-3333-4333-8333-333333333333", OTHER = "44444444-4444-4444-8444-444444444444";
const cat = (id: string, destinations: Category["destinations"]): Category => ({ id, code: "travel", name: "سفر وإقامة", icon: "travel", monthly_cap: null, receipt_required_above: 0, allows_doctor: false, active: true, sort: 1, destinations });
const cats = [cat(CAT, [{ id: D, name: "الجبيل", amount: 150, active: true }, { id: OFF, name: "قديمة", amount: 90, active: false }]), cat(OTHER, [])];
const parse = (b: Record<string, unknown>) => parseExpense({ category_id: CAT, expense_date: "2026-12-20", amount: 999, ...b }, cats, "2026-12-25");

describe("fixed travel destinations", () => {
  it("the agreed amount wins over what the device sent, and the description is filled", () => {
    expect(parse({ destination_id: D })).toMatchObject({ amount: 150, destination_id: D, description: "سفر إلى الجبيل" });
  });
  it("refuses a stopped destination and one of another category", () => {
    expect(() => parse({ destination_id: OFF })).toThrow();
    expect(() => parse({ destination_id: D, category_id: OTHER })).toThrow();
  });
  it("another place keeps the typed amount", () => {
    expect(parse({ description: "سفر إلى تبوك" })).toMatchObject({ amount: 999, destination_id: null });
  });
});

describe.skipIf(!TEST_DB.ok)(`fixed trips in the database${dbSkipNote}`, () => {
  let db: typeof import("@/lib/db"); let rep = "", admin = ""; const made: string[] = []; const dests: string[] = [];
  beforeAll(async () => {
    db = await import("@/lib/db");
    rep = (await db.query<{ id: string }>("SELECT id FROM users WHERE email='rep1@test.local'")).rows[0].id;
    admin = (await db.query<{ id: string }>("SELECT id FROM users WHERE email='admin@test.local'")).rows[0].id;
  });
  afterAll(async () => {
    await db.query("DELETE FROM notifications WHERE expense_id = ANY($1::uuid[])", [made]).catch(() => null);
    await db.query("DELETE FROM expenses WHERE id = ANY($1::uuid[])", [made]);
    await db.query("DELETE FROM expense_destinations WHERE id = ANY($1::uuid[])", [dests]);
  });
  it("holds the four agreed amounts", async () => {
    const r = await db.query<{ name: string; amount: number }>("SELECT d.name, d.amount::float8 amount FROM expense_destinations d JOIN expense_categories c ON c.id=d.category_id WHERE c.code='travel' ORDER BY d.sort LIMIT 4");
    expect(r.rows).toEqual([{ name: "الجبيل", amount: 150 }, { name: "الأحساء", amount: 200 }, { name: "حفر الباطن", amount: 400 }, { name: "الرياض", amount: 400 }]);
  });
  it("needs no receipt, and a repeat in the month is flagged but not refused", async () => {
    const { categories, listExpenses } = await import("@/lib/expenses"); const { POST } = await import("@/app/api/expenses/route"); const { riyadhToday } = await import("@/lib/riyadh-day");
    mocks.session.mockResolvedValue({ id: rep, role: "sales_rep", name: "مندوب", product_ids: [] });
    const c = (await categories()).find(x => x.code === "travel")!, d = c.destinations![1], today = riyadhToday();
    for (let i = 0; i < 2; i++) {
      const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ category_id: c.id, destination_id: d.id, amount: 1, expense_date: today }) }));
      expect(res.status).toBeLessThan(300); made.push((await res.json()).id);
      const mine = (await listExpenses({ repId: rep, month: today.slice(0, 7) } as never)).filter(e => made.includes(e.id));
      expect(mine.every(e => e.amount === d.amount && !e.flags.includes("بدون إيصال"))).toBe(true);
      expect(mine.some(e => e.flags.some(f => f.includes("الوجهة نفسها")))).toBe(i === 1);
    }
  });
  it("only the owner edits the list, and a name is not repeated", async () => {
    const { POST, PATCH } = await import("@/app/api/admin/expenses/destinations/route"); const { categories } = await import("@/lib/expenses");
    const c = (await categories()).find(x => x.code === "travel")!; const call = (f: typeof POST, b: unknown) => f(new Request("http://x", { method: "POST", body: JSON.stringify(b) }));
    mocks.session.mockResolvedValue({ id: admin, role: "admin", manager: true, name: "المدير" });
    expect((await call(POST, { category_id: c.id, name: "تجربة", amount: 10 })).status).toBe(403);
    mocks.session.mockResolvedValue({ id: admin, role: "admin", name: "المالك" });
    const ok = await call(POST, { category_id: c.id, name: "وجهة اختبار", amount: 10 }); expect(ok.status).toBe(201); const id = (await ok.json()).id; dests.push(id);
    expect((await call(POST, { category_id: c.id, name: "الجبيل", amount: 10 })).status).toBe(409);
    expect((await call(PATCH, { id, name: "وجهة اختبار", amount: 0, active: true })).status).toBe(400);
    expect((await call(PATCH, { id, name: "وجهة اختبار", amount: 20, active: false })).status).toBe(200);
    expect((await categories()).find(x => x.code === "travel")!.destinations!.some(d => d.id === id)).toBe(false);
  });
});
