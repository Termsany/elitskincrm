import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";
import { query } from "@/lib/db";
import { statusData } from "@/lib/status";
import { daySummary, fmtMoney, leftText, onPace } from "@/lib/status-core";

describe("«Status»: the words", () => {
  it("writes money short, and says what is left", () => {
    expect([fmtMoney(1_450_000), fmtMoney(42_500), fmtMoney(900)]).toEqual(["1.45 مليون", "42.5 ألف", "900"]);
    expect(leftText({ target: 100, due: 0, sales: 120 })).toBe("اكتمل"); expect(leftText({ target: 0, due: 0, sales: 0 })).toBe("بلا هدف");
  });
  it("calls nobody behind before anything is due", () => {
    expect(onPace({ target: 100, due: 0, sales: 0 })).toBe(true); expect(onPace({ target: 100, due: 50, sales: 20 })).toBe(false);
  });
  it("calls what was not made late only once the day has passed", () => {
    const c = { planned: 3, done: 1, outside: 1, last: "" };
    expect(daySummary(c, false)).toContain("2 لم تتم بعد"); expect(daySummary(c, true)).toContain("2 فائتة");
  });
});

describe.skipIf(!TEST_DB.ok)(`«Status»: the days and the visits${dbSkipNote}`, () => {
  const today = "2031-03-05"; // a Wednesday
  let rep = "", docs: string[] = [];
  beforeAll(async () => {
    await openTx();
    rep = (await query<{ id: string }>("SELECT id::text id FROM users WHERE role='sales_rep' AND active AND NOT house ORDER BY name LIMIT 1")).rows[0].id;
    docs = (await query<{ id: string }>("SELECT id::text id FROM doctors ORDER BY name LIMIT 3")).rows.map(r => r.id);
    const plan = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-03-02','2031-03-08','approved') RETURNING id::text id", [rep])).rows[0].id;
    for (const d of docs.slice(0, 2)) await query("INSERT INTO plan_items(plan_id, doctor_id, planned_date) VALUES($1,$2,$3)", [plan, d, today]);
    const visit = (doc: string, outcome: string | null, hm: string) => query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status, outcome) VALUES($1,$2,($3||' '||$4)::timestamp AT TIME ZONE 'Asia/Riyadh',$5,'completed',$6)",
      [doc, rep, today, hm, "ملاحظات زيارة تجريبية كافية", outcome]);
    await visit(docs[0], "quote", "10:15"); await visit(docs[2], null, "11:30");
  });
  afterAll(closeTx);

  it("counts the planned visits made, the ones outside the plan, and lists the one still to make", async () => {
    const s = await statusData(today), d = s.days[0];
    expect(s.days).toHaveLength(5); expect(d.d).toBe(today); expect(s.days[1].d).toBe("2031-03-04");
    expect(d.reps[rep]).toEqual({ planned: 2, done: 1, outside: 1, last: "11:30" });
    const mine = d.visits.filter(v => v.rep === rep);
    expect(mine.map(v => v.state).sort()).toEqual(["open", "outside", "plan"]);
    expect(mine.find(v => v.state === "plan")).toMatchObject({ at: "10:15", ask: "طلب عرض سعر", note: "ملاحظات زيارة تجريبية كافية" });
    expect(mine.find(v => v.state === "open")).toMatchObject({ id: null, doctorId: docs[1] });
  });
});
