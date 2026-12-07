import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectCompetitors, competitorEntrySchema, competitorKey, emptyCompetitorRow, median, priceStats, rankCompetitors, topCounts, trendPct, type Mention } from "@/lib/competitors-core";
import { visitSchema } from "@/lib/validation";

const PID = "55555555-5555-4555-8555-555555555555", VISIT = "66666666-6666-4666-8666-666666666666";
const s = vi.hoisted(() => ({ user: null as null | { id: string; role: string; manager?: boolean }, sql: [] as Array<{ sql: string; args?: unknown[] }>, known: [] as Array<{ k: string; id: string }> }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => s.user }));
vi.mock("@/lib/db", () => {
  const query = async (sql: string, args?: unknown[]) => {
    s.sql.push({ sql, args });
    if (sql.includes("SELECT norm_name k")) return { rows: s.known, rowCount: s.known.length };
    if (sql.includes("count(*)::int n FROM competitor_products")) return { rows: [{ n: (args?.[0] as string[]).length }], rowCount: 1 };
    if (sql.includes("INSERT INTO competitor_companies")) return { rows: [{ id: PID }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  return { query, pool: { query, connect: async () => ({ query, release: () => {} }) }, transaction: async (fn: (c: unknown) => unknown) => fn({ query }) };
});
import { GET, POST } from "@/app/api/competitors/route";
import { saveVisitCompetitors } from "@/lib/competitors";

beforeEach(() => { s.sql = []; s.known = []; });
const at = (d: string) => `${d}T10:00:00Z`;

describe("competitor names", () => {
  it("one key for spellings that differ in alef, ta marbuta, ya, diacritics, case and spacing", () => {
    expect(competitorKey("  Réstylane   LYFT ")).toBe(competitorKey("restylane lyft"));
    expect(competitorKey("أكوا فيلر")).toBe(competitorKey("اكوا  فيلر"));
    expect(competitorKey("كريمة")).toBe(competitorKey("كريمه"));
    expect(competitorKey("فيلَر")).toBe(competitorKey("فيلر"));
    expect(competitorKey("Juvéderm, Voluma!")).toBe(competitorKey("juvederm voluma"));
    expect(competitorKey("")).toBe("");
  });
});

describe("competitor figures", () => {
  it("median, latest, min", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(priceStats([{ price: 900, at: at("2026-11-01") }, { price: null, at: at("2026-12-01") }, { price: 700, at: at("2026-11-20") }, { price: 1000, at: at("2026-10-01") }]))
      .toEqual({ latest: 700, min: 700, median: 900, n: 3 });
    expect(priceStats([{ price: null, at: at("2026-11-01") }])).toEqual({ latest: null, min: null, median: null, n: 0 });
  });
  it("trend against the previous period, null without a base", () => {
    expect(trendPct(6, 4)).toBe(50);
    expect(trendPct(2, 4)).toBe(-50);
    expect(trendPct(3, 0)).toBeNull();
  });
  it("ranks by mentions then by distinct clinics currently using; products only mentioned before drop out", () => {
    const m = (key: string, clinic: string, usage: Mention["usage"], current = true, price: number | null = null): Mention => ({ key, clinic, usage, price, at: at("2026-12-01"), current });
    const r = rankCompetitors([
      m("a", "c1", "current"), m("a", "c1", "current"), m("a", "c2", "tried"),
      m("b", "c1", "current"), m("b", "c2", "current"), m("b", "c3", "considering", true, 500),
      m("a", "c9", "current", false), m("old", "c1", "current", false),
    ]);
    expect(r.map(x => x.key)).toEqual(["b", "a"]);
    expect(r[0]).toMatchObject({ mentions: 3, clinics: 2, prevMentions: 0, trend: null, prices: { latest: 500, n: 1 } });
    expect(r[1]).toMatchObject({ mentions: 3, clinics: 1, prevMentions: 1, prevClinics: 1, trend: 200 });
  });
  it("top cities: blanks ignored, most first", () => {
    expect(topCounts(["جدة", "الرياض", " جدة ", "", "الدمام", "الرياض", "جدة"], 2)).toEqual([{ name: "جدة", count: 3 }, { name: "الرياض", count: 2 }]);
  });
});

describe("the visit form's competitor rows", () => {
  const row = (o: Partial<ReturnType<typeof emptyCompetitorRow>>) => ({ ...emptyCompetitorRow(), ...o });
  it("drops empty rows; nothing else is required but the doctor's use", () => {
    expect(collectCompetitors([row({})])).toEqual({ items: [], error: null });
    expect(collectCompetitors([row({ name: "Filler X" })]).error).toMatch("استخدام الطبيب");
    expect(collectCompetitors([row({ productId: PID, usage: "tried" }), row({ name: " Filler X ", usage: "current", price: "٨٥٠", offer: " 5+1 " })]))
      .toEqual({ error: null, items: [{ productId: PID, usage: "tried" }, { name: "Filler X", usage: "current", price: 850, offer: "5+1" }] });
  });
  it("rejects a price that is not a number", () => {
    expect(collectCompetitors([row({ name: "X1", usage: "current", price: "abc" })]).error).toMatch("سعر");
    expect(collectCompetitors([row({ name: "X1", usage: "current", price: "12,5" })]).items[0].price).toBe(12.5);
  });
  it("the server schema: a product or a name, a known usage; the visit carries at most 10", () => {
    expect(competitorEntrySchema.safeParse({ usage: "current" }).success).toBe(false);
    expect(competitorEntrySchema.safeParse({ name: "x", usage: "current" }).success).toBe(false);
    expect(competitorEntrySchema.safeParse({ name: "Filler", usage: "sometimes" }).success).toBe(false);
    expect(competitorEntrySchema.safeParse({ productId: PID, usage: "considering", price: -1 }).success).toBe(false);
    const base = visitSchema.safeParse({ doctorId: PID, status: "completed", notes: "ملاحظات الزيارة كاملة", competitors: [{ name: "Filler", usage: "current" }] });
    expect(base.success ? base.data.competitors : base.error.issues).toEqual([{ name: "Filler", usage: "current" }]);
    expect(visitSchema.safeParse({ doctorId: PID, status: "completed", notes: "ملاحظات الزيارة كاملة", competitors: Array.from({ length: 11 }, () => ({ name: "Filler", usage: "current" })) }).success).toBe(false);
  });
});

describe("saving a visit's entries", () => {
  it("stores a typed name the catalog knows (or a merged spelling) as that product, keeps the rest as free text, in one insert", async () => {
    s.known = [{ k: competitorKey("Filler X"), id: PID }];
    const c = { query: (sql: string, args?: unknown[]) => import("@/lib/db").then(m => m.query(sql, args)) } as never;
    await saveVisitCompetitors(c, VISIT, [{ name: "filler  x", usage: "current", price: 800 }, { name: "Brand New", usage: "considering" }]);
    const insert = s.sql.filter(q => q.sql.includes("INSERT INTO visit_competitors"));
    expect(insert).toHaveLength(1);
    const [, pids, raws, keys, usage, price] = insert[0].args as unknown[][];
    expect(pids).toEqual([PID, null]);
    expect(raws).toEqual(["", "Brand New"]);
    expect(keys).toEqual(["", "brand new"]);
    expect(usage).toEqual(["current", "considering"]);
    expect(price).toEqual([800, null]);
  });
  it("no entries, no query", async () => {
    await saveVisitCompetitors({ query: async () => { throw new Error("no"); } } as never, VISIT, []);
  });
});

describe("competitor API permissions", () => {
  const post = (body: object) => POST(new Request("http://localhost/api/competitors", { method: "POST", body: JSON.stringify(body) }));
  it("a rep neither reads the report nor changes the catalog", async () => {
    s.user = { id: "r", role: "sales_rep" };
    expect((await GET(new Request("http://localhost/api/competitors?view=catalog"))).status).toBe(403);
    expect((await post({ action: "company", name: "شركة" })).status).toBe(403);
    expect(s.sql).toHaveLength(0);
  });
  it("the sales manager keeps the catalog, with an audit entry", async () => {
    s.user = { id: "77777777-7777-4777-8777-777777777777", role: "admin", manager: true };
    const r = await post({ action: "company", name: "شركة منافسة" });
    expect(r.status).toBe(200);
    expect(s.sql.some(q => q.sql.includes("INSERT INTO audit_logs"))).toBe(true);
  });
  it("rejects an unknown action or a short name with a reason", async () => {
    s.user = { id: "o", role: "admin" };
    expect((await post({ action: "drop" })).status).toBe(400);
    const r = await post({ action: "company", name: "x" });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch("حرفان");
  });
});
