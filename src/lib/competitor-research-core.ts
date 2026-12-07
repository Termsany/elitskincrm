import { z } from "zod";
import type { BetaMessage, BetaMessageParam, BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { effectiveChange, type EvidenceLevel, type Field, type KnownUser, type ProfileState, type Proposed, type Source } from "@/lib/competitor-profiles-core";

/**
 * Pure parts of the monthly competitor research (lib/competitor-research runs it): the cost caps, the request sent to Claude
 * with web search and a strict report tool, the request loop (the API call is injected) and the findings → proposals step.
 * The prompt carries the competitor's name, maker and the curated public profile only: never a clinic, doctor, rep or price
 * from the app.
 */

export const RESEARCH = {
  model: "claude-opus-5-5",
  effort: "medium" as const,
  /** web searches Claude may run for one competitor */
  maxSearches: 4,
  /** output tokens (thinking included) of one request */
  maxTokens: 12_000,
  /** requests for one competitor: the first, server-tool pauses resumed, and one reminder to report */
  maxRequests: 4,
  /** competitor products researched in one run */
  maxCompetitors: 20,
  concurrency: 3,
};
export const REPORT_TOOL = "report_changes";

export type ResearchInput = {
  name: string; company: string; whatItIs: string; ours: string[]; since: string; today: string;
  current: Pick<ProfileState, "price_text" | "price_min" | "price_max" | "presence" | "regulatory" | "evidence" | "evidence_level">;
};

const str = { type: "string" } as const;
const REPORT_SCHEMA = {
  type: "object",
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          field: { type: "string", enum: ["price", "presence", "evidence", "regulatory", "clinics"] },
          summary: str,
          revised_text: str,
          evidence_level: { type: "string", enum: ["strong", "limited", "weak", "none", "unchanged"] },
          price_min_sar: { type: ["number", "null"] },
          price_max_sar: { type: ["number", "null"] },
          clinic_name_ar: str, clinic_name_en: str, clinic_city_ar: str, clinic_city_en: str,
          sources: { type: "array", items: { type: "object", properties: { title: str, url: str }, required: ["title", "url"], additionalProperties: false } },
        },
        required: ["field", "summary", "revised_text", "evidence_level", "price_min_sar", "price_max_sar", "clinic_name_ar", "clinic_name_en", "clinic_city_ar", "clinic_city_en", "sources"],
        additionalProperties: false,
      },
    },
  },
  required: ["findings"],
  additionalProperties: false,
} as const;

const SYSTEM = `You are a market-research analyst for Elite Skin, a distributor of SFDA-registered in-clinic hair-loss medical devices in Saudi Arabia's Eastern Province. You research one competitor product with web search and report only what changed since a given date.

Look for, in this order:
1. price: new patient prices per session in Saudi Arabia or the GCC (clinic offer pages, price lists).
2. presence: the Saudi authorised agent or distributor, and SFDA registration or listing status.
3. evidence: new peer-reviewed studies of the product (or its class, labelled as class evidence) for hair loss.
4. regulatory: Saudi regulatory news that affects the product or its class (SFDA, Ministry of Health).
5. clinics: clinics in the Eastern Province (Dammam, Al Khobar, Dhahran, Qatif, Jubail, Al-Ahsa, Hafr Al-Batin) that publicly offer it.

Rules:
- Report a finding only when a page you found states it, and give that page's URL in sources. Never infer, estimate or fill a gap; "not found" is not a finding.
- Report only what is new or different from the current profile text you are given, and dated after the given date when a date is shown.
- One finding per field, combining several changes of that field; for clinics, one finding per clinic.
- revised_text: the complete new text of the field in Modern Standard Arabic, keeping every current fact that is still true and adding or correcting only what your sources show. Brand and company names stay in Latin script. Use an empty string for clinics.
- price_min_sar / price_max_sar: the revised typical range per session in SAR, the current values when the range did not change, null only when no range is known. Fill them only for price; null otherwise.
- evidence_level for evidence findings: strong (meta-analyses of randomised trials), limited (small controlled or product-specific clinical studies), weak (case series, uncontrolled or indirect data), none (nothing found); "unchanged" for any other field.
- clinic fields: the clinic name and city in Arabic and in English for clinics findings; empty strings otherwise.
- summary: one short Arabic sentence saying what changed.
- These are medical devices: never describe a product as a cure or promise results.
- When you are done, call ${REPORT_TOOL} exactly once. If nothing changed, call it with an empty findings list.`;

/** The first request of one competitor's research: web search (capped, Saudi results) and the strict report tool. */
export function buildResearchRequest(x: ResearchInput): BetaMessageStreamParams {
  const c = x.current;
  const profile = [
    `Competitor product: ${x.name}`, `Maker: ${x.company}`, `Competes with our products: ${x.ours.join(", ") || "—"}`,
    `What it is (current profile): ${x.whatItIs || "—"}`, `Profile last updated: ${x.since}`, `Today: ${x.today}`, "",
    "Current profile fields (Arabic):",
    `- price: ${c.price_text || "—"} (range: ${c.price_min ?? "null"}–${c.price_max ?? "null"} SAR)`,
    `- presence: ${c.presence || "—"}`, `- evidence (${c.evidence_level}): ${c.evidence || "—"}`, `- regulatory: ${c.regulatory || "—"}`,
  ].join("\n");
  return {
    model: RESEARCH.model, max_tokens: RESEARCH.maxTokens,
    output_config: { effort: RESEARCH.effort },
    // a declined request is retried on a fallback model inside the same call instead of failing
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    system: SYSTEM,
    tools: [
      { type: "web_search_20260318", name: "web_search", max_uses: RESEARCH.maxSearches, user_location: { type: "approximate", country: "SA", region: "Eastern Province", timezone: "Asia/Riyadh" } },
      { name: REPORT_TOOL, description: "Report the verified changes found for this competitor product, each with its source URLs. Call once, at the end.", strict: true, input_schema: REPORT_SCHEMA as unknown as { type: "object" } },
    ],
    tool_choice: { type: "auto" },
    messages: [{ role: "user", content: `${profile}\n\nResearch the changes since ${x.since} and call ${REPORT_TOOL}.` }],
  };
}

const https = z.string().trim().regex(/^https:\/\/[^\s]+$/);
const findingSchema = z.object({
  field: z.enum(["price", "presence", "evidence", "regulatory", "clinics"]),
  summary: z.string().trim().max(500),
  revised_text: z.string().trim().max(3000),
  evidence_level: z.enum(["strong", "limited", "weak", "none", "unchanged"]).catch("unchanged"),
  price_min_sar: z.number().min(0).max(1_000_000).nullable().catch(null),
  price_max_sar: z.number().min(0).max(1_000_000).nullable().catch(null),
  clinic_name_ar: z.string().trim().max(120), clinic_name_en: z.string().trim().max(120), clinic_city_ar: z.string().trim().max(60), clinic_city_en: z.string().trim().max(60),
  sources: z.array(z.object({ title: z.string().trim().max(160), url: z.string().trim().max(600) })).max(10),
});
export type Finding = z.infer<typeof findingSchema> & { sources: Source[] };

/** The report tool's input → findings that each keep at least one https source (the rest are dropped). */
export function parseReport(input: unknown): Finding[] {
  const list = (input as { findings?: unknown })?.findings;
  if (!Array.isArray(list)) return [];
  return list.flatMap(raw => {
    const f = findingSchema.safeParse(raw);
    if (!f.success) return [];
    const sources = f.data.sources.filter(s => https.safeParse(s.url).success).map(s => ({ title: s.title || new URL(s.url).hostname, url: s.url }));
    if (!sources.length) return [];
    if (f.data.field === "clinics" ? f.data.clinic_name_ar.length < 2 : !f.data.revised_text) return [];
    return [{ ...f.data, sources }];
  });
}

export type ProposalDraft = { field: Field; summary: string; proposed: Proposed; sources: Source[] };
/** Findings → at most one proposal per field, each a real change against the profile (no-ops and known clinics dropped). */
export function toProposals(p: ProfileState, users: KnownUser[], findings: Finding[]): ProposalDraft[] {
  const by = new Map<Field, Finding[]>();
  for (const f of findings) by.set(f.field, [...(by.get(f.field) || []), f]);
  const out: ProposalDraft[] = [];
  for (const [field, fs] of by) {
    const first = fs[0];
    const seen = new Set<string>(), sources = fs.flatMap(f => f.sources).filter(s => !seen.has(s.url) && (seen.add(s.url), true));
    const proposed: Proposed = field === "clinics"
      ? { field, clinics: fs.map(f => ({ name_ar: f.clinic_name_ar, name_en: f.clinic_name_en, city_ar: f.clinic_city_ar, city_en: f.clinic_city_en, note: f.summary.slice(0, 200), url: f.sources[0].url })) }
      : field === "price" ? { field, text: first.revised_text, min: first.price_min_sar, max: first.price_max_sar !== null && first.price_min_sar !== null && first.price_max_sar < first.price_min_sar ? first.price_min_sar : first.price_max_sar }
      : field === "evidence" ? { field, text: first.revised_text, level: first.evidence_level === "unchanged" ? p.evidence_level : first.evidence_level as EvidenceLevel }
      : { field, text: first.revised_text };
    const change = effectiveChange(p, users, proposed);
    if (change) out.push({ field, summary: [...new Set(fs.map(f => f.summary).filter(Boolean))].join(" ").slice(0, 600), proposed: change, sources });
  }
  return out;
}

export type ResearchResult = { findings: Finding[]; searches: number; inputTokens: number; outputTokens: number; error: string | null };
/**
 * One competitor's research: sends the request, resumes server-tool pauses, reminds once if Claude answers without the
 * report tool, and stops at RESEARCH.maxRequests. `send` is the API call (streamed in lib/competitor-research, mocked in tests).
 */
export async function researchOne(send: (p: BetaMessageStreamParams) => Promise<BetaMessage>, first: BetaMessageStreamParams): Promise<ResearchResult> {
  const messages: BetaMessageParam[] = [...first.messages];
  const r: ResearchResult = { findings: [], searches: 0, inputTokens: 0, outputTokens: 0, error: null };
  let container: string | undefined, reminded = false;
  for (let i = 0; i < RESEARCH.maxRequests; i++) {
    const m = await send({ ...first, messages, ...(container ? { container } : {}) });
    r.searches += m.usage.server_tool_use?.web_search_requests ?? 0;
    r.inputTokens += m.usage.input_tokens + (m.usage.cache_read_input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0);
    r.outputTokens += m.usage.output_tokens;
    container = m.container?.id ?? container;
    if (m.stop_reason === "refusal") return { ...r, error: "رفض النموذج الطلب" };
    const call = m.content.find(b => b.type === "tool_use" && b.name === REPORT_TOOL);
    if (call && call.type === "tool_use") return { ...r, findings: parseReport(call.input) };
    if (m.stop_reason === "max_tokens") return { ...r, error: "انقطع الرد لبلوغه الحد الأقصى" };
    messages.push({ role: "assistant", content: m.content });
    if (m.stop_reason === "pause_turn") continue;
    if (reminded) break;
    reminded = true;
    messages.push({ role: "user", content: `Call ${REPORT_TOOL} now with what you found (an empty findings list if nothing changed).` });
  }
  return { ...r, error: "لم يُرسل النموذج تقريره" };
}
