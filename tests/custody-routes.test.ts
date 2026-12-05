import { beforeEach, describe, expect, it, vi } from "vitest";

const REP = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
const s = vi.hoisted(() => ({ user: null as null | { id: string; role: string; manager?: boolean; name?: string }, sql: [] as Array<{ sql: string; args?: unknown[] }>, openCash: 0, openAssets: 0, custodyRows: 0 }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => s.user, currentSessionHash: async () => null, revokeSessions: async () => undefined }));
vi.mock("@/lib/auth", () => ({ hashPassword: async () => "hash" }));
vi.mock("@/lib/db", () => {
  const query = async (sql: string, args?: unknown[]) => {
    s.sql.push({ sql, args });
    if (sql.includes("FROM unnest($1::uuid[]) r(rep_id)") && sql.includes("CROSS JOIN LATERAL")) return { rows: [{ rep_id: REP, since: null, issued: s.openCash, returned: 0, spent: 0, pending: 0, entries: s.openCash ? 1 : 0 }], rowCount: 1 };
    if (sql.includes("FROM custody_assets WHERE rep_id = ANY")) return { rows: s.openAssets ? [{ rep_id: REP, n: s.openAssets }] : [], rowCount: 1 };
    if (sql.startsWith("SELECT name FROM users") || (sql.includes("FROM users") && sql.includes("FOR UPDATE"))) return { rows: [{ name: "Rep" }], rowCount: 1 };
    if (sql.startsWith("SELECT name,email,role")) return { rows: [{ name: "Rep", email: "r@x", role: "sales_rep" }], rowCount: 1 };
    if (sql.includes("FROM custody_moves WHERE rep_id=$1) + (SELECT count(*) FROM custody_assets")) return { rows: [{ count: s.custodyRows }], rowCount: 1 };
    if (sql.includes("SELECT\n (SELECT")) return { rows: [{ visits: 0 }], rowCount: 1 };
    if (sql.startsWith("SELECT")) return { rows: [{ count: 0 }], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  };
  return { query, pool: { query, connect: async () => ({ query, release: () => {} }) }, transaction: async (fn: (c: unknown) => unknown) => fn({ query }) };
});
import { GET as repGet } from "@/app/api/custody/route";
import { POST as ack } from "@/app/api/custody/ack/route";
import { GET as overview, POST as record } from "@/app/api/admin/custody/route";
import { POST as lifecycle } from "@/app/api/admin/reps/[id]/lifecycle/route";
import { DELETE as delUser } from "@/app/api/admin/users/[id]/route";

const owner = { id: "owner", role: "admin" }, manager = { id: "m", role: "sales_manager", manager: true }, rep = { id: REP, role: "sales_rep", name: "Rep" };
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return new Request("http://localhost/api/admin/custody", { method: "POST", body: f }); };
beforeEach(() => { s.sql = []; s.openCash = 0; s.openAssets = 0; s.custodyRows = 0; });

describe("custody permissions", () => {
  it("only the owner records custody or sees the overview: the manager and the rep get 403 and touch nothing", async () => {
    for (const u of [manager, rep]) {
      s.user = u;
      expect((await record(form({ repId: REP, kind: "cash", action: "issue", amount: "100" }))).status).toBe(403);
      expect((await overview()).status).toBe(403);
    }
    expect(s.sql).toHaveLength(0);
  });
  it("the rep reads only his own custody, whatever repId he sends; the manager reads none", async () => {
    s.user = rep;
    expect((await repGet(new Request(`http://localhost/api/custody?repId=${OTHER}`))).status).toBe(200);
    const ids = s.sql.flatMap(q => (q.args || []).flat().map(String));
    expect(ids).toContain(REP); expect(ids).not.toContain(OTHER);
    s.sql = []; s.user = manager;
    expect((await repGet(new Request(`http://localhost/api/custody?repId=${REP}`))).status).toBe(403);
    expect(s.sql).toHaveLength(0);
  });
  it("the owner reads a rep's custody by id; only the rep confirms receipt", async () => {
    s.user = owner;
    expect((await repGet(new Request(`http://localhost/api/custody?repId=${REP}`))).status).toBe(200);
    expect((await ack(new Request("http://localhost/api/custody/ack", { method: "POST", body: JSON.stringify({ type: "move", id: REP }) }))).status).toBe(403);
  });
});

describe("rep reset and delete with custody", () => {
  const params = { params: Promise.resolve({ id: REP }) };
  const post = (body: object) => lifecycle(new Request("http://localhost", { method: "POST", body: JSON.stringify(body) }), params);
  it("the reset preview and the reset itself refuse while custody is open, with a clear reason", async () => {
    s.user = owner; s.openCash = 500; s.openAssets = 1;
    const preview = await (await post({ action: "preview" })).json();
    expect(preview.blocker).toMatch(/عهدة مفتوحة.*رصيد نقدي.*1 من الأصول/);
    s.sql = [];
    const r = await post({ action: "reset", enteredName: "Rep", phrase: "تصفير", expectedCounts: preview.counts });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch("سوِّ العهدة");
    const sql = s.sql.map(q => q.sql);
    expect(sql).not.toContain("COMMIT"); expect(sql.some(q => q.startsWith("DELETE FROM visits"))).toBe(false);
  });
  it("a settled custody lets the reset run", async () => {
    s.user = owner;
    const preview = await (await post({ action: "preview" })).json();
    expect(preview.blocker).toBeNull();
    expect((await post({ action: "reset", enteredName: "Rep", phrase: "تصفير", expectedCounts: preview.counts })).status).toBe(200);
  });
  it("an account with custody records is never deleted", async () => {
    s.user = owner; s.custodyRows = 3;
    const r = await delUser(new Request(`http://localhost/api/admin/users/${REP}`, { method: "DELETE" }), params);
    expect(r.status).toBe(409);
    expect((await r.json()).blockers).toEqual([{ label: "سجل عهدة", count: 3 }]);
    expect(s.sql.map(q => q.sql).join("\n")).not.toMatch(/DELETE FROM users/);
  });
});
