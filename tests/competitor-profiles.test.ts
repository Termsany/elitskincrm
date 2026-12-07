import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { applyProposal, effectiveChange, matchClinic, profileInputSchema, wordDiff, type KnownUser, type ProfileState } from "@/lib/competitor-profiles-core";
import { buildResearchRequest, parseReport, REPORT_TOOL, RESEARCH, researchOne, toProposals, type Finding } from "@/lib/competitor-research-core";
import { SCHEDULED_JOBS, dueScheduledJobs } from "../scripts/plan-reminder-worker.mjs";
import { kindDef, notificationHref } from "@/lib/notifications/registry";
import { managerDenied } from "@/lib/manager-scope";

const CP = "11111111-1111-4111-8111-111111111111", PROD = "22222222-2222-4222-8222-222222222222", PROP = "33333333-3333-4333-8333-333333333333", RUN = "44444444-4444-4444-8444-444444444444";
type Row = Record<string, unknown>;
const s = vi.hoisted(() => ({
  user: null as null | { id: string; role: string; manager?: boolean; product_ids: string[] },
  sql: [] as Array<{ sql: string; args?: unknown[] }>,
  rows: [] as Array<[string, Row[]]>,
  ai: null as null | { provider: string; base_url: string; model: string; api_key: string },
  notices: [] as unknown[],
}));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => s.user }));
vi.mock("@/lib/db", () => {
  const query = async (sql: string, args?: unknown[]) => {
    s.sql.push({ sql, args });
    const hit = s.rows.find(([k]) => sql.includes(k));
    return hit ? { rows: hit[1], rowCount: hit[1].length } : { rows: [], rowCount: 0 };
  };
  return { query, pool: { query, connect: async () => ({ query, release: () => {} }) }, transaction: async (fn: (c: unknown) => unknown) => fn({ query }) };
});
vi.mock("@/lib/ai-provider", async orig => ({ ...(await orig<typeof import("@/lib/ai-provider")>()), loadAi: async () => s.ai }));
vi.mock("@/lib/notifications/notify", () => ({ notify: async (n: unknown) => { s.notices.push(n); return { written: 1 }; } }));
vi.mock("@/lib/rate-limit", () => ({ hitRateLimitDb: async () => ({ allowed: true }) }));
vi.mock("next/server", async orig => ({ ...(await orig<typeof import("next/server")>()), after: () => {} }));

import * as profilesRoute from "@/app/api/competitors/profiles/route";
import * as proposalsRoute from "@/app/api/competitors/proposals/route";
import * as researchRoute from "@/app/api/competitors/research/route";
import * as battleRoute from "@/app/api/competitors/battle/route";
import { decideProposal } from "@/lib/competitor-profiles";
import { claimRun, executeRun, skipReason } from "@/lib/competitor-research";

beforeEach(() => { s.sql = []; s.rows = []; s.notices = []; s.ai = null; s.user = null; });
const owner = { id: "o", role: "admin", product_ids: [] }, manager = { id: "m", role: "admin", manager: true, product_ids: [] }, rep = { id: "r", role: "sales_rep", product_ids: [PROD] };
const req = (url: string, body?: unknown, headers: Record<string, string> = {}) => new Request(`http://x${url}`, body === undefined ? { headers } : { method: "POST", body: JSON.stringify(body), headers });
const state = (p: Partial<ProfileState> = {}): ProfileState => ({ price_text: "500–900 ريال للجلسة", price_min: 500, price_max: 900, presence: "الوكيل: شركة أ", regulatory: "", evidence: "دراسة واحدة صغيرة", evidence_level: "weak", sources: [{ title: "أ", url: "https://a.example/1" }], ...p });
const user = (name_ar: string, city_ar: string, extra: Partial<KnownUser> = {}): KnownUser => ({ name_ar, name_en: "", city_ar, city_en: "", note: "", url: "https://x.example", ...extra });

describe("known clinics → the app's clinics", () => {
  const clinics = [{ id: "c1", name: "Mouwasat Hospital", city: "Dammam" }, { id: "c2", name: "مركز ابن سينا الركة", city: "الخبر" }, { id: "c3", name: "عيادات النخبة", city: "الخبر" }, { id: "c4", name: "عيادات النخبة", city: "الدمام" }];
  it("matches by name and city, in Arabic or English", () => {
    expect(matchClinic(user("مستشفى المواساة", "الدمام", { name_en: "Mouwasat Hospital", city_en: "Dammam" }), clinics)?.id).toBe("c1");
    expect(matchClinic(user("مركز ابن سينا - الركة", "الخبر"), clinics)?.id).toBe("c2");
  });
  it("never matches across cities, and returns nothing on a tie", () => {
    expect(matchClinic(user("Mouwasat Hospital", "الجبيل", { city_en: "Jubail" }), clinics)).toBeNull();
    expect(matchClinic(user("عيادات النخبة", ""), clinics)).toBeNull();
    expect(matchClinic(user("عيادات النخبة", "الدمام"), clinics)?.id).toBe("c4");
  });
});

describe("profile input", () => {
  const base = { what_it_is: "", mechanism: "", evidence_level: "none", evidence: "", sessions: "", price_text: "", price_min: null, price_max: null, presence: "", regulatory: "", strengths: [], weaknesses: [], avoid: [], sources: [], talking_points: [], known_users: [] };
  it("a verified statement needs a source; prices in order; sources are web links", () => {
    expect(profileInputSchema.safeParse(base).success).toBe(true);
    expect(profileInputSchema.safeParse({ ...base, strengths: [{ text: "موثق", verified: true, urls: [] }] }).success).toBe(false);
    expect(profileInputSchema.safeParse({ ...base, strengths: [{ text: "غير مؤكد", verified: false, urls: [] }] }).success).toBe(true);
    expect(profileInputSchema.safeParse({ ...base, price_min: 900, price_max: 500 }).success).toBe(false);
    expect(profileInputSchema.safeParse({ ...base, sources: [{ title: "مصدر", url: "javascript:alert(1)" }] }).success).toBe(false);
  });
});

describe("proposals: diff and apply", () => {
  it("a proposal that says what the profile says is no change", () => {
    expect(effectiveChange(state(), [], { field: "price", text: " 500–900  ريال للجلسة", min: 500, max: 900 })).toBeNull();
    expect(effectiveChange(state(), [], { field: "price", text: "500–900 ريال للجلسة", min: 500, max: 1000 })).not.toBeNull();
    expect(effectiveChange(state(), [], { field: "evidence", text: "دراسة واحدة صغيرة", level: "limited" })).not.toBeNull();
    expect(effectiveChange(state(), [], { field: "presence", text: "  " })).toBeNull();
  });
  it("clinics already known (same name and city, any spelling) are dropped", () => {
    const known = [user("مستشفى المواساة", "الدمام")];
    expect(effectiveChange(state(), known, { field: "clinics", clinics: [user("مستشفى  المواساة", "الدمام")] })).toBeNull();
    expect(effectiveChange(state(), known, { field: "clinics", clinics: [user("مستشفى المواساة", "الجبيل"), user("مستشفى المواساة", "الجبيل")] }))
      .toEqual({ field: "clinics", clinics: [user("مستشفى المواساة", "الجبيل")] });
  });
  it("accepting sets the field and adds the new sources once; clinics become known users", () => {
    const a = applyProposal(state(), [], { field: "price", text: "600–1000 ريال", min: 600, max: 1000 }, [{ title: "أ", url: "https://a.example/1" }, { title: "ب", url: "https://b.example" }]);
    expect(a.changed).toBe(true);
    expect(a.patch).toMatchObject({ price_text: "600–1000 ريال", price_min: 600, price_max: 1000 });
    expect(a.patch.sources!.map(x => x.url)).toEqual(["https://a.example/1", "https://b.example"]);
    const c = applyProposal(state(), [], { field: "clinics", clinics: [user("عيادة", "الخبر")] }, [{ title: "ج", url: "https://c.example" }]);
    expect(c.addUsers).toHaveLength(1);
    expect(c.patch.price_text).toBeUndefined();
    expect(applyProposal(state(), [], { field: "presence", text: "الوكيل: شركة أ" }, []).changed).toBe(false);
  });
  it("word diff keeps the common words and marks the rest", () => {
    expect(wordDiff("الوكيل شركة أ في الرياض", "الوكيل شركة ب في الرياض والدمام")).toEqual([
      { t: "same", s: "الوكيل شركة" }, { t: "del", s: "أ" }, { t: "add", s: "ب" }, { t: "same", s: "في الرياض" }, { t: "add", s: "والدمام" }]);
    expect(wordDiff("", "جديد")).toEqual([{ t: "add", s: "جديد" }]);
    expect(wordDiff("نص", "نص")).toEqual([{ t: "same", s: "نص" }]);
  });
});

describe("research request and report", () => {
  const input = { name: "Regenera Activa", company: "Human Brain Wave", whatItIs: "جهاز", ours: ["Arche"], since: "2026-11-01", today: "2026-12-03", current: state() };
  it("caps the searches and tokens, asks for Saudi results and a strict report tool", () => {
    const r = buildResearchRequest(input);
    expect(r).toMatchObject({ model: RESEARCH.model, max_tokens: RESEARCH.maxTokens, output_config: { effort: "medium" }, tool_choice: { type: "auto" } });
    const [search, report] = r.tools as unknown as Array<Record<string, unknown>>;
    expect(search).toMatchObject({ type: "web_search_20260318", max_uses: RESEARCH.maxSearches, user_location: { country: "SA" } });
    expect(report).toMatchObject({ name: REPORT_TOOL, strict: true });
    expect(JSON.stringify(report.input_schema)).toContain('"additionalProperties":false');
  });
  it("the prompt carries the competitor and its public profile only", () => {
    const text = JSON.stringify(buildResearchRequest(input).messages);
    for (const x of ["Regenera Activa", "Human Brain Wave", "Arche", "2026-11-01", "الوكيل: شركة أ"]) expect(text).toContain(x);
    expect(Object.keys(input)).toEqual(["name", "company", "whatItIs", "ours", "since", "today", "current"]);
  });
  const f = (x: Partial<Finding>) => ({ field: "price", summary: "تغير السعر", revised_text: "700–1100 ريال", evidence_level: "unchanged", price_min_sar: 700, price_max_sar: 1100,
    clinic_name_ar: "", clinic_name_en: "", clinic_city_ar: "", clinic_city_en: "", sources: [{ title: "عرض", url: "https://clinic.example/offer" }], ...x });
  it("keeps only findings with an https source and a text (or a clinic name)", () => {
    const out = parseReport({ findings: [f({}), f({ sources: [{ title: "", url: "http://plain.example" }] }), f({ field: "presence", revised_text: "" }), f({ field: "clinics", revised_text: "", clinic_name_ar: "عيادة الشرق", clinic_city_ar: "الدمام" }), { bad: true }] });
    expect(out.map(x => x.field)).toEqual(["price", "clinics"]);
    expect(parseReport(null)).toEqual([]);
  });
  it("one proposal per field; no-ops and known clinics dropped; a reversed range is fixed", () => {
    const fs = parseReport({ findings: [
      f({ price_max_sar: 500 }), f({ field: "presence", revised_text: "الوكيل: شركة أ" }),
      f({ field: "evidence", revised_text: "تجربة عشوائية جديدة", evidence_level: "unchanged" }),
      f({ field: "clinics", clinic_name_ar: "مستشفى المواساة", clinic_city_ar: "الدمام" }), f({ field: "clinics", clinic_name_ar: "عيادة جديدة", clinic_city_ar: "الخبر", sources: [{ title: "ب", url: "https://b.example" }] }),
    ] });
    const out = toProposals(state(), [user("مستشفى المواساة", "الدمام")], fs);
    expect(out.map(p => p.field)).toEqual(["price", "evidence", "clinics"]);
    expect(out[0].proposed).toEqual({ field: "price", text: "700–1100 ريال", min: 700, max: 700 });
    expect(out[1].proposed).toMatchObject({ level: "weak" });
    expect(out[2].proposed).toMatchObject({ clinics: [{ name_ar: "عيادة جديدة", url: "https://b.example" }] });
    expect(out[2].sources.map(x => x.url)).toEqual(["https://clinic.example/offer", "https://b.example"]);
  });
});

const msg = (stop: BetaMessage["stop_reason"], content: unknown[], searches = 0): BetaMessage => ({
  id: "m", type: "message", role: "assistant", model: RESEARCH.model, stop_reason: stop, stop_sequence: null, content, container: { id: "cont_1", expires_at: "" },
  usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 10, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: searches } },
} as unknown as BetaMessage);
const report = (findings: unknown[]) => ({ type: "tool_use", id: "t", name: REPORT_TOOL, input: { findings } });

describe("research loop (API mocked)", () => {
  const first = buildResearchRequest({ name: "X", company: "Y", whatItIs: "", ours: [], since: "2026-11-01", today: "2026-12-03", current: state() });
  it("resumes a paused turn in the same container and reads the report", async () => {
    const send = vi.fn().mockResolvedValueOnce(msg("pause_turn", [{ type: "text", text: "…" }], 3)).mockResolvedValueOnce(msg("tool_use", [report([])], 1));
    const r = await researchOne(send, first);
    expect(r).toMatchObject({ findings: [], searches: 4, inputTokens: 220, outputTokens: 100, error: null });
    expect(send.mock.calls[1][0]).toMatchObject({ container: "cont_1" });
    expect(send.mock.calls[1][0].messages).toHaveLength(2);
  });
  it("reminds once when the answer has no report, then gives up", async () => {
    const send = vi.fn().mockResolvedValue(msg("end_turn", [{ type: "text", text: "لا شيء" }]));
    const r = await researchOne(send, first);
    expect(send).toHaveBeenCalledTimes(2);
    expect(r.error).toBeTruthy();
  });
  it("stops on a refusal or a cut answer", async () => {
    expect((await researchOne(vi.fn().mockResolvedValue(msg("refusal", [])), first)).error).toBeTruthy();
    expect((await researchOne(vi.fn().mockResolvedValue(msg("max_tokens", [{ type: "text", text: "…" }])), first)).error).toBeTruthy();
  });
});

describe("research run", () => {
  const competitor = { id: CP, name: "Regenera Activa", company: "HBW", what_it_is: "جهاز", since: "2026-11-01", ours: ["Arche"], users: [], ...state() };
  it("skips without Claude, with the reason recorded", async () => {
    expect(skipReason(null)).toBeTruthy();
    expect(skipReason({ provider: "openai", base_url: "", model: "gpt", api_key: "k" })).toContain("Claude");
    expect(skipReason({ provider: "anthropic", base_url: "", model: "m", api_key: "k" })).toBeNull();
    s.rows = [["UPDATE competitor_research_runs", [{ id: RUN, status: "skipped", reason: "x", proposals: 0 }]]];
    await executeRun(RUN, "2026-12-03");
    const up = s.sql.find(q => q.sql.includes("UPDATE competitor_research_runs"))!;
    expect(up.args!.slice(0, 3)).toEqual([RUN, "skipped", skipReason(null)]);
    expect(s.sql.some(q => q.sql.includes("FROM competitor_profiles cp"))).toBe(false);
    expect(s.notices).toHaveLength(0);
  });
  it("stores the proposals, never touches a profile, and sends one notice", async () => {
    s.rows = [["ORDER BY cp.updated_at, p.name LIMIT $1", [competitor]], ["UPDATE competitor_research_runs", [{ id: RUN, status: "done", reason: "", proposals: 1 }]]];
    const send = vi.fn().mockResolvedValue(msg("tool_use", [report([{ field: "price", summary: "سعر جديد", revised_text: "800 ريال", evidence_level: "unchanged", price_min_sar: 800, price_max_sar: 800,
      clinic_name_ar: "", clinic_name_en: "", clinic_city_ar: "", clinic_city_en: "", sources: [{ title: "عرض", url: "https://clinic.example" }] }])], 2));
    await executeRun(RUN, "2026-12-03", send);
    const ins = s.sql.find(q => q.sql.includes("INSERT INTO competitor_profile_proposals"))!;
    expect(ins.args![1]).toEqual([CP]);
    expect(ins.args![2]).toEqual(["price"]);
    expect(s.sql.some(q => /UPDATE competitor_profiles|INSERT INTO competitor_profiles/.test(q.sql))).toBe(false);
    expect(s.sql.find(q => q.sql.includes("UPDATE competitor_research_runs"))!.args!.slice(1, 7)).toEqual(["done", "", RESEARCH.model, 1, 1, 2]);
    expect(s.notices).toEqual([expect.objectContaining({ kind: "competitor_research", to: { group: "admins" } })]);
  });
  it("an API failure on every competitor fails the run (the worker retries)", async () => {
    s.rows = [["ORDER BY cp.updated_at, p.name LIMIT $1", [competitor]], ["UPDATE competitor_research_runs", [{ id: RUN, status: "failed", reason: "x", proposals: 0 }]]];
    vi.spyOn(console, "error").mockImplementation(() => {});
    await executeRun(RUN, "2026-12-03", vi.fn().mockRejectedValue(new Error("boom")));
    expect(s.sql.find(q => q.sql.includes("UPDATE competitor_research_runs"))!.args![1]).toBe("failed");
    expect(s.notices).toHaveLength(0);
  });
  it("one run per key: a done or running run is not claimed again", async () => {
    expect(await claimRun("2026-12", "schedule", null)).toBeNull();
    expect(s.sql[0].sql).toMatch(/ON CONFLICT \(run_key\) DO UPDATE[\s\S]*WHERE competitor_research_runs.status IN \('skipped','failed'\)/);
  });
});

describe("accept or reject a proposal", () => {
  it("accepting applies the change as research and logs it", async () => {
    s.rows = [["FROM competitor_profile_proposals WHERE id=$1", [{ competitor_id: CP, field: "price", proposed: { field: "price", text: "800 ريال", min: 800, max: 800 }, sources: [{ title: "ب", url: "https://b.example" }] }]],
      ["FROM competitor_profiles cp WHERE cp.competitor_product_id=$1 FOR UPDATE", [state()]]];
    expect(await decideProposal("o", PROP, true)).toEqual({ changed: true });
    const up = s.sql.find(q => q.sql.startsWith("UPDATE competitor_profiles"))!;
    expect(up.sql).toContain("updated_by='research'");
    expect(up.args!.slice(1, 4)).toEqual(["800 ريال", 800, 800]);
    expect(s.sql.find(q => q.sql.includes("SET status=$2"))!.args).toEqual([PROP, "accepted", "o"]);
    expect(s.sql.find(q => q.sql.includes("audit_logs"))!.args!.slice(0, 3)).toEqual(["o", "accept", "competitor_profile_proposal"]);
  });
  it("rejecting leaves the profile alone; a decided proposal is not found", async () => {
    s.rows = [["FROM competitor_profile_proposals WHERE id=$1", [{ competitor_id: CP, field: "presence", proposed: { field: "presence", text: "ب" }, sources: [] }]]];
    await decideProposal("o", PROP, false);
    expect(s.sql.some(q => q.sql.startsWith("UPDATE competitor_profiles"))).toBe(false);
    expect(s.sql.find(q => q.sql.includes("SET status=$2"))!.args![1]).toBe("rejected");
    s.rows = [];
    await expect(decideProposal("o", PROP, true)).rejects.toMatchObject({ status: 404 });
  });
});

describe("who may do what", () => {
  it("a rep gets no profiles, no proposals and no research", async () => {
    s.user = rep;
    expect((await profilesRoute.GET(req("/api/competitors/profiles"))).status).toBe(403);
    expect((await profilesRoute.POST(req("/api/competitors/profiles", {}))).status).toBe(403);
    expect((await proposalsRoute.GET()).status).toBe(403);
    expect((await proposalsRoute.POST(req("/api/competitors/proposals", { id: PROP, accept: true }))).status).toBe(403);
    expect((await researchRoute.POST()).status).toBe(403);
  });
  it("a rep's battle cards are limited to his products and his own reports", async () => {
    s.user = rep;
    expect((await battleRoute.GET()).status).toBe(200);
    const cards = s.sql.find(q => q.sql.includes("FROM competitor_profiles cp JOIN competitor_products p"))!;
    expect(cards.args).toEqual([[PROD]]);
    const mine = s.sql.find(q => q.sql.includes("FROM visit_competitors vc"))!;
    expect(mine.sql).toContain("v.sales_rep_id=$1");
    expect(mine.args).toEqual(["r"]);
    expect(s.sql.some(q => q.sql.includes("competitor_profile_proposals"))).toBe(false);
  });
  it("the sales manager reads everything and changes nothing", async () => {
    s.user = manager;
    expect((await proposalsRoute.GET()).status).toBe(200);
    expect((await profilesRoute.POST(req("/api/competitors/profiles", {}))).status).toBe(403);
    expect((await proposalsRoute.POST(req("/api/competitors/proposals", { id: PROP, accept: true }))).status).toBe(403);
    expect((await researchRoute.POST()).status).toBe(403);
    for (const p of ["/api/competitors/profiles", "/api/competitors/proposals", "/api/competitors/research"]) {
      expect(managerDenied(p, "POST"), p).toBe(true);
      expect(managerDenied(p, "GET"), p).toBe(false);
    }
  });
  it("the owner's edits are validated; the schedule needs the cron secret", async () => {
    s.user = owner;
    expect((await profilesRoute.POST(req("/api/competitors/profiles", { kind: "competitor", id: CP, profile: { evidence_level: "certain" } }))).status).toBe(400);
    s.rows = [["INSERT INTO competitor_research_runs", [{ id: RUN }]]];
    expect((await researchRoute.POST()).status).toBe(202);
    s.user = null;
    expect((await researchRoute.GET(req("/api/competitors/research"))).status).toBe(403);
  });
});

describe("schedule and notice", () => {
  it("runs on the 3rd from 03:20 Riyadh, once a month, through the proxy", () => {
    const job = SCHEDULED_JOBS.find(j => j.job === "competitor_research")!;
    expect(job).toMatchObject({ path: "/api/competitors/research", monthDay: 3, at: [3, 20], until: 24, retryMin: 60 });
    const due = (iso: string) => dueScheduledJobs({}, new Date(iso)).map((j: { job: string; period: string }) => `${j.job}@${j.period}`);
    expect(due("2026-12-03T00:19:00.000Z")).not.toContain("competitor_research@2026-12");
    expect(due("2026-12-03T00:20:00.000Z")).toContain("competitor_research@2026-12");
    expect(dueScheduledJobs({ competitor_research: "2026-12" }, new Date("2026-12-03T05:00:00.000Z")).some((j: { job: string }) => j.job === "competitor_research")).toBe(false);
    const proxy = readFileSync(path.resolve(__dirname, "../src/proxy.ts"), "utf8");
    expect(proxy.match(/const CRON_PATHS = \[([^\]]*)\]/)![1]).toContain('"/api/competitors/research"');
  });
  it("the notice opens the proposals", () => {
    expect(kindDef("competitor_research").title).toBe("تحديثات مقترحة للمنافسين");
    expect(notificationHref({ kind: "competitor_research" }, "admin")).toBe("/sales?tab=competitors&view=proposals");
  });
});
