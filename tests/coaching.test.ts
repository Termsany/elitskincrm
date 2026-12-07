import { beforeEach, describe, expect, it, vi } from "vitest";
import { canEditRide, canSeeRide, competencyTrends, coverageFlag, rideSaveSchema, scoreAverage, seeRideSql, shareProblem, sortCoverage, viewerOf, type Viewer } from "@/lib/coaching-core";

const REP = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", RIDE = "33333333-3333-4333-8333-333333333333";
const s = vi.hoisted(() => ({ user: null as null | { id: string; role: string; manager?: boolean }, sql: [] as Array<{ sql: string; args?: unknown[] }>, ride: null as null | Record<string, unknown> }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => s.user }));
vi.mock("@/lib/db", () => {
  const query = async (sql: string, args?: unknown[]) => {
    s.sql.push({ sql, args });
    if (sql.includes("WHERE r.id=$1")) return { rows: s.ride ? [s.ride] : [], rowCount: s.ride ? 1 : 0 };
    return { rows: [], rowCount: 0 };
  };
  return { query, pool: { query, connect: async () => ({ query, release: () => {} }) }, transaction: async (fn: (c: unknown) => unknown) => fn({ query }) };
});
import { GET as list, POST as create } from "@/app/api/coaching/route";
import { GET as one, PATCH as save, POST as act } from "@/app/api/coaching/[id]/route";

const owner = { id: "o0000000-0000-4000-8000-000000000000", role: "admin" }, manager = { id: "44444444-4444-4444-8444-444444444444", role: "admin", manager: true }, rep = { id: REP, role: "sales_rep" };
const ride = (over: Record<string, unknown> = {}) => ({ id: RIDE, rep_id: REP, rep_name: "R", coach_id: manager.id, coach_name: "M", ride_date: "2026-12-01", status: "draft", overall: null, strengths: "", development: "", actions: [], shared_at: null, acknowledged_at: null, created_at: "", ...over });
const params = { params: Promise.resolve({ id: RIDE }) };
const req = (url: string, init?: RequestInit) => new Request(`http://localhost${url}`, init);
beforeEach(() => { s.sql = []; s.ride = null; });

describe("who sees and edits a ride", () => {
  const o: Viewer = { id: "o", kind: "owner" }, m: Viewer = { id: "m", kind: "manager" }, m2: Viewer = { id: "m2", kind: "manager" }, r: Viewer = { id: "r", kind: "rep" }, r2: Viewer = { id: "r2", kind: "rep" };
  const draft = { coach_id: "m", rep_id: "r", status: "draft" }, shared = { ...draft, status: "shared" };
  it("a draft is seen by its coach and the owner only; a shared ride also by the other manager and its rep", () => {
    expect([o, m, m2, r, r2].map(v => canSeeRide(v, draft))).toEqual([true, true, false, false, false]);
    expect([o, m, m2, r, r2].map(v => canSeeRide(v, shared))).toEqual([true, true, true, true, false]);
  });
  it("only the coach edits, never the owner reading a manager's ride, never a rep", () => {
    expect([o, m, m2, r].map(v => canEditRide(v, shared))).toEqual([false, true, false, false]);
  });
  it("the SQL rule matches", () => {
    expect(seeRideSql(o, 2)).toBe("true");
    expect(seeRideSql(m, 2)).toBe("(r.coach_id=$2 OR r.status='shared')");
    expect(seeRideSql(r, 3, "x")).toBe("(x.rep_id=$3 AND x.status='shared')");
  });
  it("the session decides the viewer: the manager is admin with `manager`", () => {
    expect(viewerOf(owner)?.kind).toBe("owner");
    expect(viewerOf(manager)?.kind).toBe("manager");
    expect(viewerOf(rep)?.kind).toBe("rep");
    expect(viewerOf({ id: "x", role: "accountant" })).toBeNull();
  });
});

describe("scores, trends and coverage", () => {
  it("averages the scored competencies only", () => {
    expect(scoreAverage({ planning: 4, needs: 3, crm: 2 })).toBe(3);
    expect(scoreAverage({ planning: 4, needs: 3 })).toBe(3.5);
    expect(scoreAverage({})).toBeNull();
  });
  it("orders each competency's points by date and compares the last two; unobserved competencies stay empty", () => {
    const t = competencyTrends([{ date: "2026-11-20", scores: { planning: 3 } }, { date: "2026-10-01", scores: { planning: 2, needs: 1 } }, { date: "2026-12-01", scores: { planning: 2 } }]);
    const planning = t.find(x => x.key === "planning")!, needs = t.find(x => x.key === "needs")!, crm = t.find(x => x.key === "crm")!;
    expect(planning.points.map(p => p.score)).toEqual([2, 3, 2]);
    expect(planning).toMatchObject({ latest: 2, delta: -1 });
    expect(needs).toMatchObject({ latest: 1, delta: null });
    expect(crm).toMatchObject({ points: [], latest: null, delta: null });
    expect(t).toHaveLength(8);
  });
  it("a draft needs a score, the overall rating and an action before it is shared", () => {
    expect(shareProblem({ overall: 3, scores: {}, actions: [{ title: "x", due: "2026-12-10" }] })).toMatch("كفاءة");
    expect(shareProblem({ overall: null, scores: { crm: 2 }, actions: [{ title: "x", due: "2026-12-10" }] })).toMatch("التقييم العام");
    expect(shareProblem({ overall: 3, scores: { crm: 2 }, actions: [] })).toMatch("إجراء");
    expect(shareProblem({ overall: 3, scores: { crm: 2 }, actions: [{ title: "x", due: "2026-12-10" }] })).toBeNull();
  });
  it("flags a rep without a shared ride for over 30 days (or never) and lists the longest wait first", () => {
    expect(coverageFlag("2026-11-07", "2026-12-07")).toEqual({ days: 30, stale: false });
    expect(coverageFlag("2026-11-06", "2026-12-07")).toEqual({ days: 31, stale: true });
    expect(coverageFlag(null, "2026-12-07")).toEqual({ days: null, stale: true });
    const rows = sortCoverage([
      { id: "a", name: "أ", last: "2026-12-01", month: 1, avg: 3, open: 0 },
      { id: "b", name: "ب", last: "2026-10-01", month: 0, avg: 2, open: 1 },
      { id: "c", name: "ت", last: null, month: 0, avg: null, open: 0 },
    ], "2026-12-07");
    expect(rows.map(r => r.id)).toEqual(["c", "b", "a"]);
  });
  it("validates what the coach saves: 4 levels, at most 5 dated actions", () => {
    expect(rideSaveSchema.safeParse({ scores: { planning: 4, crm: null } }).success).toBe(true);
    expect(rideSaveSchema.safeParse({ scores: { planning: 5 } }).success).toBe(false);
    expect(rideSaveSchema.safeParse({ scores: { unknown: 2 } }).success).toBe(false);
    expect(rideSaveSchema.safeParse({ actions: Array.from({ length: 6 }, () => ({ title: "زيارة مشتركة", due: "2026-12-20" })) }).success).toBe(false);
    expect(rideSaveSchema.safeParse({ actions: [{ title: "زيارة مشتركة", due: "20-12-2026" }] }).success).toBe(false);
  });
});

describe("coaching API permissions", () => {
  it("a rep reads only his own rides whatever rep he asks for, and cannot open a ride or see the coverage", async () => {
    s.user = rep;
    expect((await list(req(`/api/coaching?rep=${OTHER}`))).status).toBe(200);
    const args = s.sql.flatMap(q => (q.args || []).flat().map(String));
    expect(args).toContain(REP); expect(args).not.toContain(OTHER);
    expect(s.sql[0].sql).toContain("r.rep_id=$2 AND r.status='shared'");
    s.sql = [];
    expect((await create(req("/api/coaching", { method: "POST", body: JSON.stringify({ repId: REP, day: "2026-12-01" }) }))).status).toBe(403);
    expect((await list(req("/api/coaching?view=coverage"))).status).toBe(403);
    expect(s.sql).toHaveLength(0);
  });
  it("a rep gets 404 on another rep's ride and on his own draft; he reads his shared ride", async () => {
    s.user = rep;
    s.ride = ride({ rep_id: OTHER, status: "shared" });
    expect((await one(req(`/api/coaching/${RIDE}`), params))!.status).toBe(404);
    s.ride = ride();
    expect((await one(req(`/api/coaching/${RIDE}`), params))!.status).toBe(404);
    s.ride = ride({ status: "shared" });
    const res = (await one(req(`/api/coaching/${RIDE}`), params))!;
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ editable: false, isRep: true });
  });
  it("a rep cannot save a ride; only a rep acknowledges", async () => {
    s.user = rep; s.ride = ride({ status: "shared" });
    expect((await save(req(`/api/coaching/${RIDE}`, { method: "PATCH", body: JSON.stringify({ strengths: "x" }) }), params))!.status).toBe(403);
    s.user = manager;
    expect((await act(req(`/api/coaching/${RIDE}`, { method: "POST", body: JSON.stringify({ action: "ack" }) }), params))!.status).toBe(403);
  });
  it("another manager sees a manager's draft as 404 and cannot edit his shared ride", async () => {
    s.user = { ...manager, id: OTHER };
    s.ride = ride();
    expect((await one(req(`/api/coaching/${RIDE}`), params))!.status).toBe(404);
    s.ride = ride({ status: "shared" });
    expect((await save(req(`/api/coaching/${RIDE}`, { method: "PATCH", body: JSON.stringify({ strengths: "x" }) }), params))!.status).toBe(403);
  });
});
