import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));

import { GET, POST, PUT } from "@/app/api/admin/merge/route";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

const A = "00000000-0000-4000-8000-0000000000a1", B = "00000000-0000-4000-8000-0000000000b1";
const OWNER = { id: "o", role: "admin", name: "المالك" };
const get = (q = "") => GET(new Request(`http://x/api/admin/merge${q}`));
const send = (method: "POST" | "PUT", body: unknown) => (method === "POST" ? POST : PUT)(new Request("http://x", { method, body: JSON.stringify(body) }));

describe("«مراجعة التكرارات» is the owner's only (route level, before the database)", () => {
  beforeEach(() => mocks.session.mockReset());
  it("a rep, the sales manager and a signed-out visitor get 403 on every action", async () => {
    for (const who of [null, { id: "r", role: "sales_rep" }, { id: "m", role: "admin", manager: true }]) {
      mocks.session.mockResolvedValue(who);
      expect((await get()).status).toBe(403);
      expect((await get(`?kind=doctor&keep=${A}&drop=${B}`)).status).toBe(403);
      expect((await send("POST", { kind: "doctor", keep: A, drop: B })).status).toBe(403);
      expect((await send("PUT", { kind: "doctor", a: A, b: B })).status).toBe(403);
    }
  });
  it("a bad preview request answers 400", async () => {
    mocks.session.mockResolvedValue(OWNER);
    expect((await get(`?kind=visit&keep=${A}&drop=${B}`)).status).toBe(400);
    expect((await get(`?kind=doctor&keep=x&drop=${B}`)).status).toBe(400);
  });
});

// Against a disposable test database only (tests/helpers/test-db.ts decides; never a shared or production one).
const LOCAL = TEST_DB.ok;
describe.skipIf(!LOCAL)(`reviewing and merging a duplicate doctor (test database)${dbSkipNote}`, async () => {
  const { query } = await import("@/lib/db");
  let keep = "", drop = "", other = "", rep = "", owner = "";
  const name = `Dr. Merge Review ${Date.now() % 100000}`;

  beforeAll(async () => {
    owner = (await query<{ id: string }>("SELECT id FROM users WHERE role='admin' AND active ORDER BY created_at LIMIT 1")).rows[0].id;
    rep = (await query<{ id: string }>("SELECT id FROM users WHERE role='sales_rep' ORDER BY created_at LIMIT 1")).rows[0].id;
    const ins = (n: string, phone: string) => query<{ id: string }>("INSERT INTO doctors(name, clinic_name, city, phone, classification) VALUES($1,'Merge Review Clinic','Riyadh',$2,'A') RETURNING id", [n, phone]);
    keep = (await ins(name, "0559990001")).rows[0].id;
    drop = (await ins(name.toLowerCase().replace("dr. ", ""), "+966 55 999 0001")).rows[0].id;
    other = (await ins(`Dr. Salma Unrelated ${Date.now() % 100000}`, "")).rows[0].id;
    await query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status) VALUES($1,$2,now() - interval '2 days',$4,$3),($1,$2,now() - interval '1 day',$4,$3)", [drop, rep, "completed", "زيارة لاختبار الدمج"]);
    await query("INSERT INTO doctor_followups(doctor_id, sales_rep_id, title, due_at) VALUES($1,$2,'متابعة',now() + interval '3 days')", [drop, rep]);
    // an older follow-up on the kept record that the other record's visits (after it) already answered
    await query("INSERT INTO doctor_followups(doctor_id, sales_rep_id, title, due_at, created_at) VALUES($1,$2,'متابعة قديمة',now() - interval '1 day',now() - interval '5 days')", [keep, rep]);
    mocks.session.mockResolvedValue({ ...OWNER, id: owner });
  });
  afterAll(async () => {
    const ids = [keep, drop, other];
    await query("DELETE FROM merge_log WHERE keep_id = ANY($1::uuid[]) OR drop_id = ANY($1::uuid[])", [ids]);
    await query("DELETE FROM merge_dismissals WHERE a = ANY($1::uuid[]) OR b = ANY($1::uuid[])", [ids]);
    await query("DELETE FROM doctor_followups WHERE doctor_id = ANY($1::uuid[])", [ids]);
    await query("DELETE FROM visits WHERE doctor_id = ANY($1::uuid[])", [ids]);
    await query("UPDATE doctors SET merged_into=NULL WHERE id = ANY($1::uuid[])", [ids]);
    await query("DELETE FROM doctors WHERE id = ANY($1::uuid[])", [ids]);
  });

  const pairOf = async () => {
    const j = await (await get()).json() as { doctors: Array<{ a: string; b: string; score: number; strength: string; sides: Array<{ id: string; visits: number; rep: string | null; last_visit: string | null }> }> };
    return j.doctors.find(p => [p.a, p.b].sort().join() === [keep, drop].sort().join());
  };

  it("suggests the pair with its confidence, visits, last visit and rep", async () => {
    const p = await pairOf();
    expect(p).toBeDefined();
    expect(p!.strength).toBe("strong");
    expect(p!.score).toBe(100);
    const d = p!.sides.find(s => s.id === drop)!;
    expect(d.visits).toBe(2);
    expect(d.rep).toBeTruthy();
    expect(d.last_visit).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("shows what would move before the merge, and changes nothing", async () => {
    const r = await get(`?kind=doctor&keep=${keep}&drop=${drop}`);
    expect(r.status).toBe(200);
    expect((await r.json()).moves).toEqual([{ label: "زيارة", n: 2 }, { label: "متابعة", n: 1 }, { label: "متابعة مفتوحة تُغلق لأن الطبيب زِير بعدها", n: 1 }]);
    expect((await query("SELECT count(*)::int n FROM visits WHERE doctor_id=$1", [drop])).rows[0].n).toBe(2);
  });

  it("«ليسا مكررين» hides a pair for good", async () => {
    const p = (await (await get()).json()).doctors.find((x: { a: string; b: string }) => [x.a, x.b].includes(other));
    expect(p).toBeUndefined(); // a different name is never suggested
    expect((await send("PUT", { kind: "doctor", a: drop, b: keep })).status).toBe(200);
    expect(await pairOf()).toBeUndefined();
    await query("DELETE FROM merge_dismissals WHERE kind='doctor' AND a = ANY($1::uuid[])", [[keep, drop]]);
    expect(await pairOf()).toBeDefined();
  });

  it("the merge goes through the existing mergeDoctors: everything moves and the duplicate is closed", async () => {
    const spelled = name.toLowerCase().replace("dr. ", "");
    expect((await send("POST", { kind: "doctor", keep, drop, name: "Someone Else" })).status).toBe(409);
    const r = await send("POST", { kind: "doctor", keep, drop, name: spelled });
    expect(r.status).toBe(200);
    expect((await r.json()).result).toMatchObject({ visits: 2, doctor_followups: 1, followups_closed: 1 });
    expect((await query("SELECT name FROM doctors WHERE id=$1", [keep])).rows[0].name).toBe(spelled);
    expect((await query("SELECT count(*)::int n FROM doctor_followups WHERE doctor_id=$1 AND status='open'", [keep])).rows[0].n).toBe(1);
    expect((await query("SELECT count(*)::int n FROM visits WHERE doctor_id=$1", [keep])).rows[0].n).toBe(2);
    expect((await query("SELECT status, merged_into FROM doctors WHERE id=$1", [drop])).rows[0]).toEqual({ status: "inactive", merged_into: keep });
    expect(await pairOf()).toBeUndefined();
    expect((await get(`?kind=doctor&keep=${keep}&drop=${drop}`)).status).toBe(409);
  });
});
