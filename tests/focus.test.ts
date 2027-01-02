import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";
import { query } from "@/lib/db";
import { addFocus, focusList, removeFocus, runFocusAlert, setEvery } from "@/lib/focus";
import { focusState, lateMessage } from "@/lib/focus-core";

describe("focus list rules", () => {
  it("is late once more than its interval passed since the last visit", () => {
    expect(focusState("2031-03-01", "2031-01-01", 14, "2031-03-15")).toMatchObject({ days: 14, state: "soon" });
    expect(focusState("2031-03-01", "2031-01-01", 14, "2031-03-16")).toMatchObject({ days: 15, state: "late" });
    expect(focusState("2031-03-01", "2031-01-01", 14, "2031-03-05")).toMatchObject({ days: 4, state: "ok" });
  });

  it("counts a doctor never visited from the day he was added", () => {
    expect(focusState(null, "2031-03-01", 7, "2031-03-03")).toMatchObject({ days: null, state: "ok" });
    expect(focusState(null, "2031-03-01", 7, "2031-03-09")).toMatchObject({ days: null, state: "late" });
  });

  it("names the late doctors in the owner's notice under a title line", () => {
    const m = lateMessage([{ name: "د. سامي", clinic: "عيادة النور", days: 20, every: 14, lastRep: "هند" }, { name: "د. ليلى", clinic: "", days: null, every: 7, lastRep: "" }]);
    expect(m.split("\n")).toEqual([
      "قائمة التركيز: طبيبين بلا زيارة في موعدها",
      "د. سامي (عيادة النور): آخر زيارة من 20 يوم (هند)، والمطلوب كل 14 يوم",
      "د. ليلى: لم يُزر منذ إضافته، والمطلوب كل 7 أيام",
    ]);
  });
});

describe.skipIf(!TEST_DB.ok)(`focus list with the database${dbSkipNote}`, () => {
  const today = "2031-03-05";
  let owner = "", a = "", b = "", docs: string[] = [];
  beforeAll(async () => {
    await openTx();
    await query("DELETE FROM focus_doctors");
    owner = (await query<{ id: string }>("SELECT id::text id FROM users WHERE role='admin' AND active LIMIT 1")).rows[0].id;
    [a, b] = (await query<{ id: string }>("SELECT id::text id FROM users WHERE role='sales_rep' AND active AND NOT house ORDER BY name LIMIT 2")).rows.map(r => r.id);
    // doctors of its own, so no visit already in the test database counts for them
    docs = (await query<{ id: string }>("INSERT INTO doctors(name, clinic_name) VALUES('طبيب تركيز أول','عيادة اختبار التركيز'),('طبيب تركيز ثاني','عيادة اختبار التركيز') RETURNING id::text id")).rows.map(r => r.id);
    const visit = (rep: string, day: string, note: string) => query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status, outcome) VALUES($1,$2,($3||' 10:00')::timestamp AT TIME ZONE 'Asia/Riyadh',$4,'completed','quote')", [docs[0], rep, day, note]);
    await visit(a, "2031-03-01", "ملاحظات المندوب الأول على الزيارة"); await visit(b, "2031-03-03", "ملاحظات المندوب الثاني على الزيارة");
  });
  afterAll(closeTx);

  it("adds doctors once, tells the reps, and follows their visits", async () => {
    expect(await addFocus(docs, 14, owner, today)).toBe(2);
    expect(await addFocus(docs, 14, owner, today)).toBe(0);
    // added_at is the real clock: put it on the test's day
    await query("UPDATE focus_doctors SET added_at=$1::date", [today]);
    const told = await query<{ n: number }>("SELECT count(*)::int n FROM task_notifications WHERE kind='focus_list' AND notification_date=$1 AND user_id = ANY($2::uuid[])", [today, [a, b]]);
    expect(told.rows[0].n).toBe(2);
    const seen = (await focusList(today)).find(d => d.id === docs[0])!;
    expect(seen).toMatchObject({ days: 2, state: "ok" });
    expect(seen.visits.map(v => [v.note, v.ask])).toEqual([["ملاحظات المندوب الثاني على الزيارة", "طلب عرض سعر"], ["ملاحظات المندوب الأول على الزيارة", "طلب عرض سعر"]]);
  });

  it("shows a rep when a colleague visited, but not what the colleague wrote", async () => {
    const seen = (await focusList(today, a)).find(d => d.id === docs[0])!;
    expect(seen.lastRep).not.toBe("");
    expect(seen.visits.map(v => !!v.note)).toEqual([false, true]);
    expect(seen.asks).toHaveLength(1);
  });

  it("names a late doctor to the owner once, not every day", async () => {
    expect(await setEvery(docs[0], 1)).toBe(true);
    expect((await focusList(today))[0]).toMatchObject({ id: docs[0], state: "late" });
    expect((await runFocusAlert(today)).items).toBe(1);
    expect((await runFocusAlert("2031-03-06")).items).toBe(0);
    expect(await removeFocus(docs[0], today)).toBe(true);
    expect((await focusList(today)).map(d => d.id)).toEqual([docs[1]]);
  });
});
