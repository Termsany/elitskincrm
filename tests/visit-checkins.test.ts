import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import pg from "pg";
import { checkinTime, deleteCheckin, linkCheckin, openCheckins, recordCheckin } from "@/lib/visit-checkins";
import { flushQueue, queuedCheckin } from "@/lib/idempotency-queue";
import { visitSchema } from "@/lib/validation";

const mock = vi.hoisted(() => ({ user: vi.fn(), query: vi.fn(), connect: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mock.user }));
vi.mock("@/lib/db", () => ({ query: mock.query, pool: { connect: mock.connect } }));
vi.mock("@/lib/visit-insights", () => ({ analyzeVisit: async () => undefined }));
import { POST } from "@/app/api/visits/checkins/route";
import { POST as postVisit } from "@/app/api/visits/route";

const NOW = new Date("2026-12-08T09:00:00Z");
const H = 3600 * 1000;

describe("check-in capture time", () => {
  it("is now when the phone sends none, and the phone's time when sent late (offline), up to 36 hours", () => {
    expect(checkinTime(undefined, NOW).at).toEqual(NOW);
    expect(checkinTime(new Date(NOW.getTime() - 30 * H).toISOString(), NOW).at).toEqual(new Date(NOW.getTime() - 30 * H));
    expect(checkinTime(new Date(NOW.getTime() - 37 * H).toISOString(), NOW).error).toMatch("36 ساعة");
  });
  it("is never in the future (a few minutes of clock skew count as now) and must be a date", () => {
    expect(checkinTime(new Date(NOW.getTime() + 2 * 60000).toISOString(), NOW).at).toEqual(NOW);
    expect(checkinTime(new Date(NOW.getTime() + 10 * 60000).toISOString(), NOW).error).toMatch("المستقبل");
    expect(checkinTime("غير", NOW).error).toBe("وقت الحضور غير صحيح");
  });
});

describe("offline check-in queue", () => {
  it("keeps the tap time and the phone's key; a re-send carries the same key", async () => {
    const q = queuedCheckin({ doctorId: "d", clientKey: "k", lat: 26.4, lng: 50.1, accuracy_m: 9 }, new Date("2026-12-08T07:10:00Z"), "د. ريم");
    expect(q.payload).toEqual({ doctorId: "d", clientKey: "k", lat: 26.4, lng: 50.1, accuracy_m: 9, checkedInAt: "2026-12-08T07:10:00.000Z" });
    const sent: unknown[] = [];
    const r = await flushQueue([q], async p => { sent.push(p); return { status: 201 }; });
    expect(r.synced).toBe(1);
    expect(sent).toEqual([q.payload]); // no visitedAt added: that fill is for visits only
  });
});

describe("POST /api/visits/checkins", () => {
  const post = (body: unknown) => POST(new Request("http://localhost/api/visits/checkins", { method: "POST", body: JSON.stringify(body) }));
  const body = { doctorId: "11111111-1111-4111-8111-111111111111", clientKey: "22222222-2222-4222-8222-222222222222" };
  beforeEach(() => { vi.resetAllMocks(); mock.user.mockResolvedValue({ id: "33333333-3333-4333-8333-333333333333", role: "sales_rep", name: "مندوب" }); });
  it("is for reps only", async () => {
    mock.user.mockResolvedValue({ id: "a", role: "admin", name: "المالك" });
    expect((await post(body)).status).toBe(403);
    expect(mock.query).not.toHaveBeenCalled();
  });
  it("refuses a check-in sent more than 36 hours after it was made, before touching the database", async () => {
    const r = await post({ ...body, checkedInAt: new Date(Date.now() - 40 * H).toISOString() });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch("36 ساعة");
    expect(mock.query).not.toHaveBeenCalled();
  });
});

describe("POST /api/visits links the check-in", () => {
  it("inside the visit's transaction, for this rep and doctor, on the Riyadh day of the visit", async () => {
    vi.resetAllMocks();
    const rep = "33333333-3333-4333-8333-333333333333", doctorId = "11111111-1111-4111-8111-111111111111";
    mock.user.mockResolvedValue({ id: rep, role: "sales_rep", name: "مندوب" });
    const calls: Array<[string, unknown[]]> = [];
    mock.connect.mockResolvedValue({ release: vi.fn(), query: vi.fn(async (sql: string, vals: unknown[] = []) => {
      calls.push([sql, vals]);
      return sql.startsWith("INSERT INTO visits") ? { rows: [{ id: "v1" }] } : { rows: [], rowCount: 0 };
    }) });
    const visitedAt = new Date(Date.now() - 2 * 3600_000).toISOString(); // recent: visits older than the back-date window are refused
    const r = await postVisit(new Request("http://localhost/api/visits", { method: "POST", body: JSON.stringify({ doctorId, notes: "زيارة مكتملة للطبيب", status: "completed", visitedAt, presentedProducts: [] }) }));
    expect(r.status).toBe(201);
    const link = calls.findIndex(([sql]) => sql.includes("UPDATE visit_checkins SET visit_id"));
    expect(calls[link][1]).toEqual([rep, doctorId, new Date(visitedAt), "v1"]);
    expect(link).toBeGreaterThan(calls.findIndex(([sql]) => sql.startsWith("INSERT INTO visits")));
    expect(calls.at(-1)![0]).toBe("COMMIT");
  });
});

describe("orders left the visit form", () => {
  it("the form no longer offers orders; the server still accepts them from visits queued by older builds", () => {
    const src = readFileSync("src/app/visits/new/NewVisitClient.tsx", "utf8");
    expect(src).not.toMatch(/orderItems|OrderBox|"order"/);
    const old = visitSchema.safeParse({ doctorId: "11111111-1111-4111-8111-111111111111", notes: "زيارة قديمة من الجهاز", status: "completed", orderItems: [{ productId: "22222222-2222-4222-8222-222222222222", quantity: 2 }] });
    expect(old.success && old.data.orderItems).toHaveLength(1);
  });
});

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM visit_checkins LIMIT 0").then(() => true, () => false) : false;
afterAll(async () => { await db?.end(); });

describe.skipIf(!reachable)("check-ins against PostgreSQL (rolled back)", () => {
  it("idempotent per tap, one open check-in per doctor and day, and the visit takes its time and place; another rep can't use it", async () => {
    const c = await db!.connect();
    try {
      await c.query("BEGIN");
      const user = async (n: string) => (await c.query("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,'x','sales_rep') RETURNING id::text id", [n, `${n}@checkin.test`])).rows[0].id as string;
      const repA = await user("checkin-a"), repB = await user("checkin-b");
      const doctor = (await c.query("INSERT INTO doctors(name) VALUES('Checkin Doctor') RETURNING id::text id")).rows[0].id as string;
      const visit = async (rep: string, at: string) => (await c.query("INSERT INTO visits(doctor_id,sales_rep_id,visited_at,notes,status,lat,lng,accuracy_m) VALUES($1,$2,$3,'checkin test visit','completed',24.1,46.1,500) RETURNING id::text id", [doctor, rep, at])).rows[0].id as string;
      const key = "44444444-4444-4444-8444-444444444444";
      const arrived = new Date("2026-12-07T07:05:00Z"); // 10:05 Riyadh

      const first = await recordCheckin(c, repA, { doctorId: doctor, clientKey: key, at: arrived, lat: 26.43, lng: 50.1, accuracy_m: 8 });
      expect(first?.created).toBe(true);
      const again = await recordCheckin(c, repA, { doctorId: doctor, clientKey: key, at: new Date("2026-12-07T09:00:00Z") });
      expect(again).toMatchObject({ created: false, checkin: { id: first!.checkin.id } });
      const secondTap = await recordCheckin(c, repA, { doctorId: doctor, clientKey: "55555555-5555-4555-8555-555555555555", at: new Date("2026-12-07T08:00:00Z") });
      expect(secondTap).toMatchObject({ created: false, checkin: { id: first!.checkin.id } });
      expect(await recordCheckin(c, repA, { doctorId: "66666666-6666-4666-8666-666666666666", clientKey: "77777777-7777-4777-8777-777777777777", at: arrived })).toBeNull();
      expect((await openCheckins(c, repA, "2026-12-07")).map(x => x.doctor_name)).toEqual(["Checkin Doctor"]);

      // rep B: same key is his own tap; he can neither delete nor complete rep A's check-in
      expect(await deleteCheckin(c, repB, first!.checkin.id)).toBe(false);
      const visitB = await visit(repB, "2026-12-07T15:00:00Z");
      expect(await linkCheckin(c, repB, doctor, visitB, new Date("2026-12-07T15:00:00Z"))).toBeNull();
      expect((await c.query("SELECT visited_at FROM visits WHERE id=$1", [visitB])).rows[0].visited_at).toEqual(new Date("2026-12-07T15:00:00Z"));
      const tapB = await recordCheckin(c, repB, { doctorId: doctor, clientKey: key, at: new Date("2026-12-09T07:00:00Z") });
      expect(tapB?.created).toBe(true);
      expect(tapB?.checkin.id).not.toBe(first!.checkin.id);

      // a visit on another day does not take it
      const nextDay = await visit(repA, "2026-12-08T07:00:00Z");
      expect(await linkCheckin(c, repA, doctor, nextDay, new Date("2026-12-08T07:00:00Z"))).toBeNull();

      // rep A records the visit in the evening: time and location come from the check-in
      const late = await visit(repA, "2026-12-07T16:30:00Z");
      expect(await linkCheckin(c, repA, doctor, late, new Date("2026-12-07T16:30:00Z"))).toMatchObject({ id: first!.checkin.id });
      expect((await c.query("SELECT visited_at, lat, lng, accuracy_m FROM visits WHERE id=$1", [late])).rows[0]).toEqual({ visited_at: arrived, lat: 26.43, lng: 50.1, accuracy_m: 8 });
      expect(await openCheckins(c, repA, "2026-12-07")).toEqual([]);
      expect(await deleteCheckin(c, repA, first!.checkin.id)).toBe(false); // used by a visit
      // deleting the visit reopens the check-in
      await c.query("DELETE FROM visits WHERE id=$1", [late]);
      expect(await openCheckins(c, repA, "2026-12-07")).toHaveLength(1);
      expect(await deleteCheckin(c, repA, first!.checkin.id)).toBe(true);
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });
});
