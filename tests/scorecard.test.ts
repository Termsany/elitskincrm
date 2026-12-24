import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { card, checkRules, DEFAULT_RULES, line } from "@/lib/scorecard-core";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

describe("«بطاقة الأداء»: the formula", () => {
  const pct = (s: number, v: number, c: number | null) => card({ sales: { actual: s, target: 100 }, visits: { actual: v, target: 100 }, collection: { actual: c, target: c === null ? null : 100 } }, DEFAULT_RULES);
  it("80%, 90% and 75% give 40, 27 and 15 points, then 82 (AC-17)", () => {
    const c = pct(80, 90, 75);
    expect([c.lines.sales.points, c.lines.visits.points, c.lines.collection.points]).toEqual([40, 27, 15]);
    expect(c.score).toBe(82); expect(c.complete).toBe(true);
  });
  it("without a collection target the card is incomplete and shows no score — never 67", () => {
    const c = pct(80, 90, null);
    expect(c.complete).toBe(false); expect(c.missing).toEqual(["collection"]); expect(c.score).toBeNull();
    expect(c.lines.sales.points).toBe(40);
  });
  it("a ratio above 100% counts as 100% and the real ratio is kept beside it", () => {
    expect(line(150, 100, 50)).toMatchObject({ raw_pct: 150, pct: 100, points: 50 });
    expect(line(0, 100, 30)).toMatchObject({ pct: 0, points: 0 });
    expect(line(5, 0, 20).points).toBeNull();
  });
  it("points are added before rounding", () => {
    // 33.3% × 50 + 33.3% × 30 + 33.3% × 20 = 33.3 → 33, not 16.7 + 10 + 6.7 rounded apart
    expect(card({ sales: { actual: 1, target: 3 }, visits: { actual: 1, target: 3 }, collection: { actual: 1, target: 3 } }, DEFAULT_RULES).score).toBe(33);
  });
  it("an element with weight 0 is not needed for a complete card", () => {
    const c = card({ sales: { actual: 80, target: 100 }, visits: { actual: 50, target: 100 }, collection: { actual: null, target: null } }, { sales: 60, visits: 40, collection: 0, daily_visits: 10 });
    expect(c.complete).toBe(true); expect(c.score).toBe(68);
  });
  it("the rules must add up to 100 with 1–40 visits a day", () => {
    expect(checkRules({ sales: 50, visits: 30, collection: 20, daily_visits: 10 })).toEqual(DEFAULT_RULES);
    expect(checkRules({ sales: 50, visits: 30, collection: 30, daily_visits: 10 })).toContain("100");
    expect(checkRules({ sales: 50, visits: 30, collection: 20, daily_visits: 0 })).toContain("اليومية");
    expect(checkRules(null)).toEqual(expect.any(String));
  });
});

describe.skipIf(!TEST_DB.ok)("«بطاقة الأداء» against PostgreSQL", () => {
  let c: Awaited<ReturnType<typeof openTx>>; const id: Record<string, string> = {};
  const MONTH = "2026-10", TODAY = "2026-12-10";
  beforeAll(async () => {
    c = await openTx();
    id.owner = (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES('Card Owner','card-owner@test.local','x','admin') RETURNING id")).rows[0].id;
    id.rep = (await c.query("INSERT INTO users(name,email,password_hash,role,active) VALUES('Card Rep','card-rep@test.local','x','sales_rep',true) RETURNING id")).rows[0].id;
    id.product = (await c.query("INSERT INTO products(name, rep_id, active) VALUES('CARDPRODUCT',$1,true) RETURNING id", [id.rep])).rows[0].id;
    id.doctor = (await c.query("INSERT INTO doctors(name) VALUES('Card Doctor') RETURNING id")).rows[0].id;
    // two invoices fall due in October (one paid, one half open), one in November, one cancelled
    const inv = async (n: number, date: string, due: number, total: number, unpaid: number, status = 1) => {
      await c.query("INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,payment_status,net,tax,total,paid,unpaid,refund,modified) VALUES($1,$2,$3,$4,900001,'Card Clinic',$5,$6,$7,$8,$9,$10,0,'')",
        [990000 + n, `C${n}`, date, due, status, total / 1.15, total - total / 1.15, total, total - unpaid, unpaid]);
      await c.query("INSERT INTO daftra_invoice_items(invoice_id,line,item,quantity,unit_price,net,tax) VALUES($1,1,'CARDPRODUCT 50ml',1,$2,$2,$3)", [990000 + n, total / 1.15, total - total / 1.15]);
    };
    await inv(1, "2026-09-20", 30, 1150, 0); await inv(2, "2026-10-05", 10, 2300, 1150); await inv(3, "2026-10-20", 30, 1150, 1150); await inv(4, "2026-10-01", 0, 5000, 5000, 3);
    for (const d of ["2026-10-04", "2026-10-05", "2026-10-06"]) await c.query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status) VALUES($1,$2,($3::date + time '10:00') AT TIME ZONE 'Asia/Riyadh','زيارة تمت للطبيب','completed')", [id.doctor, id.rep, d]);
  });
  afterAll(async () => { await closeTx(); });

  it("collection reads what fell due in the month and how much of it is no longer open", async () => {
    const { collectionRows } = await import("@/lib/scorecard");
    const [r] = await collectionRows(MONTH, [id.rep]);
    expect(r.invoices).toBe(2);
    expect(Math.round(r.due)).toBe(3450); expect(Math.round(r.collected)).toBe(2300);
  });
  it("the rules are dated versions", async () => {
    const { loadRules, saveRules } = await import("@/lib/scorecard");
    await saveRules({ sales: 60, visits: 20, collection: 20, daily_visits: 8 }, id.owner, "2026-11");
    expect(await loadRules("2026-10")).toEqual({ sales: 50, visits: 30, collection: 20, daily_visits: 10 });
    expect((await loadRules("2026-11")).sales).toBe(60);
  });
  it("without a sales target the card is incomplete and cannot be approved", async () => {
    const { approveCard, scorecards } = await import("@/lib/scorecard");
    const card1 = (await scorecards(MONTH, TODAY, id.rep)).cards[0];
    expect(card1.lines.collection.pct).toBeCloseTo(66.7, 1);
    // October 2026 has 21 Sun–Thu days: 3 visits of 210
    expect(card1.lines.visits).toMatchObject({ actual: 3, target: 210 });
    expect(card1.complete).toBe(false); expect(card1.missing).toContain("sales");
    await expect(approveCard({ id: id.owner, role: "admin" }, id.rep, MONTH, TODAY)).rejects.toThrow("غير مكتملة");
  });
  it("only the owner approves, only a finished month, and the approved card stays as it was frozen", async () => {
    const { approveCard, reopenCard, scorecards, withoutCollectionAmounts } = await import("@/lib/scorecard");
    await c.query("INSERT INTO rep_scorecards(rep_id, month, score, card) VALUES($1,'2026-09-01',71,$2)", [id.rep, JSON.stringify({ lines: { sales: { actual: 1, target: 2, raw_pct: 50, pct: 50, weight: 50, points: 25 }, visits: { actual: 1, target: 1, raw_pct: 100, pct: 100, weight: 30, points: 30 }, collection: { actual: 80, target: 100, raw_pct: 80, pct: 80, weight: 20, points: 16 } }, score: 71, complete: true, missing: [], rules: { sales: 50, visits: 30, collection: 20, daily_visits: 10 } })]);
    const sept = (await scorecards("2026-09", TODAY, id.rep)).cards[0];
    expect(sept.score).toBe(71); expect(sept.approved).not.toBeNull();
    // the sales manager gets the collection ratio, not its amounts
    expect(withoutCollectionAmounts(sept).lines.collection).toMatchObject({ actual: null, target: null, pct: 80, points: 16 });
    await expect(approveCard({ id: id.owner, role: "admin", manager: true }, id.rep, MONTH, TODAY)).rejects.toMatchObject({ status: 403 });
    await expect(approveCard({ id: id.owner, role: "admin" }, id.rep, "2026-12", TODAY)).rejects.toThrow("لم ينتهِ");
    await expect(approveCard({ id: id.owner, role: "admin" }, id.rep, "2026-09", TODAY)).rejects.toMatchObject({ status: 409 });
    await expect(reopenCard({ id: id.owner, role: "admin" }, id.rep, "2026-09", "")).rejects.toThrow("سبب");
    await reopenCard({ id: id.owner, role: "admin" }, id.rep, "2026-09", "تصحيح هدف الشهر");
    expect((await scorecards("2026-09", TODAY, id.rep)).cards[0].approved).toBeNull();
    expect(Number((await c.query("SELECT count(*) n FROM audit_logs WHERE entity='scorecard' AND action='reopen'")).rows[0].n)).toBe(1);
  });
});
