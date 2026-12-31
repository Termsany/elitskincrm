import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));
import { clinicCoverage, skipText, type ClinicDoctor } from "@/lib/clinic-doctors-core";
import { addDays } from "@/lib/fmt";
import { riyadhToday } from "@/lib/riyadh-day";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

const row = (o: Partial<ClinicDoctor>): ClinicDoctor => ({ rep_id: "r1", rep_name: "أ", day: "2026-12-20", clinic_id: "c1", clinic_name: "", doctor_id: "d1", doctor_name: "", specialty: "", cls: "A", state: "visited", reason: null, note: "", tried_status: null, days_since: null, ...o });

describe("counting", () => {
  it("counts seen, explained and unexplained, and an entry of that day as explained", () => {
    const { reps, missed } = clinicCoverage([row({}), row({ doctor_id: "d2", state: "open" }), row({ doctor_id: "d3", state: "explained", reason: "busy" }), row({ doctor_id: "d4", state: "tried", tried_status: "cancelled" })]);
    expect(reps).toEqual([{ rep_id: "r1", rep_name: "أ", clinics: 1, expected: 4, visited: 1, explained: 2, open: 1 }]);
    expect(missed.map(m => m.doctor_id)).toEqual(["d2", "d3", "d4"]);
  });
  it("a clinic with one doctor is left out; a doctor in two clinics the same day counts once", () => {
    expect(clinicCoverage([row({})]).reps).toEqual([]);
    const two = clinicCoverage([row({}), row({ doctor_id: "d2", state: "open" }), row({ clinic_id: "c2", doctor_id: "d3" }), row({ clinic_id: "c2", doctor_id: "d2", state: "open" })]).reps[0];
    expect(two).toMatchObject({ clinics: 2, expected: 3, visited: 2, open: 1 });
  });
  it("the reason as shown", () => {
    expect(skipText(row({ state: "explained", reason: "other", note: "في مؤتمر" }))).toBe("في مؤتمر");
    expect(skipText(row({ state: "tried", tried_status: "postponed" }))).toBe("تأجلت الزيارة");
  });
});

describe.skipIf(!TEST_DB.ok)(`the clinic's other doctors${dbSkipNote}`, () => {
  let db: typeof import("@/lib/db"); const reps: string[] = [], docs: string[] = []; let clinic = "", other = "", visit = "";
  const day = riyadhToday(), as = (i: number) => mocks.session.mockResolvedValue({ id: reps[i], role: "sales_rep", name: "مندوب", product_ids: [] });
  const q = async (s: string, v: unknown[] = []) => (await db.query<{ id: string }>(s, v)).rows[0]?.id;
  const addVisit = (rep: number, doc: number, status = "completed", at = "now()", place: string | null = null) =>
    q(`INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status, clinic_id) VALUES($1,$2,${at},'ملاحظة اختبار أطباء العيادة',$3,$4) RETURNING id`, [docs[doc], reps[rep], status, place]);
  const get = async (qs = "") => { const { GET } = await import("@/app/api/visits/clinic-doctors/route"); const r = await GET(new Request(`http://x/${qs}`)); return { status: r.status, doctors: ((await r.json()).doctors ?? []) as ClinicDoctor[] }; };
  const mine = async (qs = "") => (await get(qs)).doctors.filter(d => docs.includes(d.doctor_id)).map(d => [docs.indexOf(d.doctor_id), d.state]);
  const post = async (b: unknown) => { const { POST } = await import("@/app/api/visits/clinic-doctors/route"); return (await POST(new Request("http://x", { method: "POST", body: JSON.stringify(b) }))).status; };

  beforeAll(async () => {
    db = await import("@/lib/db");
    for (const m of ["rep1@test.local", "rep2@test.local"]) reps.push((await q("SELECT id FROM users WHERE email=$1", [m]))!);
    clinic = (await q("INSERT INTO clinics(name) VALUES('عيادة أطباء العيادة') RETURNING id"))!; other = (await q("INSERT INTO clinics(name) VALUES('عيادة أخرى لأطباء العيادة') RETURNING id"))!;
    // 0 visited · 1 to see · 2 main clinic elsewhere, linked here · 3 inactive · 4 paused · 5 month complete · 6 another clinic
    for (let i = 0; i < 7; i++) docs.push((await q("INSERT INTO doctors(name, clinic_name, clinic_id, clinic_link_manual, status, classification) VALUES($1,'عيادة',$2,true,$3,'C') RETURNING id", [`طبيب العيادة ${i}`, i === 2 || i === 6 ? other : clinic, i === 3 ? "inactive" : "active"]))!);
    await db.query("INSERT INTO doctor_clinics(doctor_id, clinic_id) VALUES($1,$2)", [docs[2], clinic]);
    await db.query("INSERT INTO doctor_month_pauses(rep_id, doctor_id, month) VALUES($1,$2,date_trunc('month',$3::date)::date)", [reps[0], docs[4], day]);
    visit = (await addVisit(0, 0))!;
  });
  afterAll(async () => {
    await db.query("DELETE FROM visits WHERE doctor_id = ANY($1::uuid[])", [docs]);
    await db.query("DELETE FROM doctors WHERE id = ANY($1::uuid[])", [docs]);
    await db.query("DELETE FROM clinics WHERE id = ANY($1::uuid[])", [[clinic, other]]);
  });

  it("lists the active doctors of the clinic he did not see, not the inactive, paused or those of another clinic", async () => {
    as(0); expect((await mine(`?visitId=${visit}`)).sort()).toEqual([[1, "open"], [2, "open"], [5, "open"]]);
    as(1); expect((await get(`?visitId=${visit}`)).status).toBe(404); expect(await mine()).toEqual([]);
  });
  it("leaves out a doctor whose visits for the month were complete before that day", async () => {
    const { clinicDoctors } = await import("@/lib/clinic-doctors");
    // on the 1st there is no earlier day in the month, so the check uses a day of the previous month
    const d = `${addDays(`${day.slice(0, 7)}-01`, -1).slice(0, 7)}-15`;
    await db.query("UPDATE doctors SET created_at='2020-01-01' WHERE id = ANY($1::uuid[])", [docs]);
    const a = await addVisit(1, 5, "completed", `'${d}T10:00:00+03:00'::timestamptz - interval '3 days'`), b = await addVisit(1, 0, "completed", `'${d}T10:00:00+03:00'::timestamptz`);
    const seen = (await clinicDoctors(d, d, reps[1])).map(x => docs.indexOf(x.doctor_id));
    expect(seen).toContain(1); expect(seen).toContain(4); expect(seen).not.toContain(5);
    // class A (4 a month) is due again a week after his last visit, not before
    await db.query("UPDATE doctors SET classification='A' WHERE id = ANY($1::uuid[])", [[docs[1], docs[4]]]);
    const c = await addVisit(1, 1, "completed", `'${d}T10:00:00+03:00'::timestamptz - interval '3 days'`), e = await addVisit(1, 4, "completed", `'${d}T10:00:00+03:00'::timestamptz - interval '8 days'`);
    const due = (await clinicDoctors(d, d, reps[1])).map(x => docs.indexOf(x.doctor_id));
    expect(due).not.toContain(1); expect(due).toContain(4);
    await db.query("UPDATE doctors SET classification='C' WHERE id = ANY($1::uuid[])", [[docs[1], docs[4]]]);
    await db.query("DELETE FROM visits WHERE id = ANY($1::uuid[])", [[a, b, c, e]]);
  });
  it("a reason closes the doctor, can be changed, and is refused for anyone he does not owe one", async () => {
    as(0);
    expect(await post({ day, doctorIds: [docs[1]], reason: "busy" })).toBe(200);
    expect(await post({ day, doctorIds: [docs[1]], reason: "other", note: "في مؤتمر" })).toBe(200);
    expect(await mine()).not.toContainEqual([1, "open"]);
    expect((await get(`?visitId=${visit}`)).doctors.find(d => d.doctor_id === docs[1])).toMatchObject({ state: "explained", reason: "other", note: "في مؤتمر" });
    expect(await post({ day, doctorIds: [docs[2]], reason: "other" })).toBe(400);
    for (const i of [0, 3, 4, 6]) expect(await post({ day, doctorIds: [docs[i]], reason: "busy" })).toBe(409);
    expect(await post({ day: addDays(day, 1), doctorIds: [docs[2]], reason: "busy" })).toBe(400);
    expect(await post({ day: addDays(day, -30), doctorIds: [docs[2]], reason: "busy" })).toBe(400);
    as(1); expect(await post({ day, doctorIds: [docs[2]], reason: "busy" })).toBe(409);
    mocks.session.mockResolvedValue({ id: reps[0], role: "admin", name: "م", product_ids: [] }); expect(await post({ day, doctorIds: [docs[2]], reason: "busy" })).toBe(403);
  });
  it("a cancelled entry explains; a visit takes over, reason or not; the reason is never a visit", async () => {
    as(0); await addVisit(0, 2, "cancelled"); await addVisit(0, 1, "completed");
    expect(await mine()).toEqual([[5, "open"]]);
    mocks.session.mockResolvedValue({ id: reps[0], role: "admin", name: "م", product_ids: [] });
    const { GET } = await import("@/app/api/admin/visits/clinic-coverage/route");
    const j = await (await GET(new Request(`http://x/?period=today&repId=${reps[0]}`))).json();
    expect(j.missed.filter((m: ClinicDoctor) => docs.includes(m.doctor_id)).map((m: ClinicDoctor) => [docs.indexOf(m.doctor_id), m.state]).sort()).toEqual([[2, "tried"], [5, "open"]]);
    as(0); mocks.session.mockResolvedValue({ id: reps[0], role: "sales_rep", name: "م", product_ids: [] });
    expect((await GET(new Request("http://x/"))).status).toBe(403);
  });
  it("merging doctors keeps the reason once", async () => {
    await db.query("INSERT INTO clinic_doctor_skips(rep_id, doctor_id, day, reason) VALUES($1,$2,$4,'busy'),($1,$3,$4,'later'),($1,$3,$4::date-1,'absent')", [reps[0], docs[5], docs[6], day]);
    const owner = (await q("SELECT id FROM users WHERE role='admin' ORDER BY created_at LIMIT 1"))!;
    const { mergeDoctors } = await import("@/lib/merge"); await mergeDoctors(docs[5], docs[6], owner);
    const r = await db.query("SELECT reason FROM clinic_doctor_skips WHERE doctor_id=$1 ORDER BY day", [docs[5]]);
    expect(r.rows.map(x => x.reason)).toEqual(["absent", "busy"]);
    await db.query("DELETE FROM merge_log WHERE keep_id=$1", [docs[5]]); await db.query("UPDATE doctors SET merged_into=NULL WHERE id=$1", [docs[6]]);
  });
});
