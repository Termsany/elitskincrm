import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessage, BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { query } from "@/lib/db";
import { AiError, anthropicError, loadAi, PROVIDERS } from "@/lib/ai-provider";
import { notify } from "@/lib/notifications/notify";
import type { KnownUser, ProfileState } from "@/lib/competitor-profiles-core";
import { buildResearchRequest, RESEARCH, researchOne, toProposals, type ProposalDraft } from "@/lib/competitor-research-core";

/**
 * The monthly competitor research: one run per key (the Riyadh month for the schedule, the day for the owner's run), each
 * competitor product with a profile researched by Claude with capped web search, the changes stored as proposals for the
 * owner to accept or reject. Never writes a profile. Without Claude (no key, or another provider) the run is recorded as
 * skipped with the reason.
 */

export type Send = (p: BetaMessageStreamParams) => Promise<BetaMessage>;
type Run = { id: string; status: string; reason: string; proposals: number };

/** Starts the run of `key`, or null when it is already running or done (a skipped, failed or stale run starts again). */
export async function claimRun(key: string, trigger: "schedule" | "owner", userId: string | null): Promise<string | null> {
  const r = await query<{ id: string }>(`INSERT INTO competitor_research_runs(run_key, trigger, triggered_by) VALUES($1,$2,$3)
    ON CONFLICT (run_key) DO UPDATE SET status='running', reason='', competitors=0, proposals=0, searches=0, input_tokens=0, output_tokens=0, errors='[]'::jsonb,
      started_at=now(), finished_at=NULL, triggered_by=EXCLUDED.triggered_by
    WHERE competitor_research_runs.status IN ('skipped','failed') OR (competitor_research_runs.status='running' AND competitor_research_runs.started_at < now() - interval '2 hours')
    RETURNING id::text id`, [key, trigger, userId]);
  return r.rows[0]?.id ?? null;
}

const finish = (id: string, f: { status: "done" | "skipped" | "failed"; reason?: string; model?: string; competitors?: number; proposals?: number; searches?: number; input?: number; output?: number; errors?: unknown[] }) =>
  query<Run>(`UPDATE competitor_research_runs SET status=$2, reason=$3, model=$4, competitors=$5, proposals=$6, searches=$7, input_tokens=$8, output_tokens=$9, errors=$10, finished_at=now()
    WHERE id=$1 RETURNING id::text id, status, reason, proposals`,
  [id, f.status, f.reason || "", f.model || "", f.competitors || 0, f.proposals || 0, f.searches || 0, f.input || 0, f.output || 0, JSON.stringify(f.errors || [])]).then(r => r.rows[0]);

/** Why the research cannot run with the saved AI settings, or null when Claude is set up. */
export function skipReason(cfg: Awaited<ReturnType<typeof loadAi>>): string | null {
  if (!cfg) return "لم يُربط التطبيق بالذكاء الاصطناعي";
  if (cfg.provider !== "anthropic") return `البحث في الويب يتطلب Claude، والمزوّد المختار ${PROVIDERS.find(p => p.id === cfg.provider)?.name || cfg.provider}`;
  return null;
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

/**
 * Researches every active competitor product with a profile (the least recently updated first, RESEARCH.maxCompetitors at
 * most) and stores the proposals; one notice to the admins when there are any. `send` replaces the API call in tests.
 */
export async function executeRun(runId: string, today: string, send?: Send): Promise<Run> {
  const cfg = await loadAi(), skip = send ? null : skipReason(cfg);
  if (skip) return finish(runId, { status: "skipped", reason: skip });
  const call: Send = send || (p => new Anthropic({ apiKey: cfg!.api_key }).beta.messages.stream(p).finalMessage());
  const list = (await query<ProfileState & { id: string; name: string; company: string; what_it_is: string; since: string; ours: string[]; users: KnownUser[] }>(`
    SELECT p.id::text id, p.name, c.name company, cp.what_it_is, (cp.updated_at AT TIME ZONE 'Asia/Riyadh')::date::text since,
      cp.price_text, cp.price_min::float8 price_min, cp.price_max::float8 price_max, cp.presence, cp.regulatory, cp.evidence, cp.evidence_level, cp.sources,
      ARRAY(SELECT pr.name FROM competitor_product_targets t JOIN products pr ON pr.id=t.product_id WHERE t.competitor_product_id=p.id ORDER BY pr.name) ours,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('name_ar', u.name_ar, 'name_en', u.name_en, 'city_ar', u.city_ar, 'city_en', u.city_en, 'note', u.note, 'url', u.url))
        FROM competitor_known_users u WHERE u.competitor_product_id=p.id), '[]'::jsonb) users
    FROM competitor_profiles cp JOIN competitor_products p ON p.id=cp.competitor_product_id AND p.active JOIN competitor_companies c ON c.id=p.company_id
    ORDER BY cp.updated_at, p.name LIMIT $1`, [RESEARCH.maxCompetitors])).rows;
  if (!list.length) return finish(runId, { status: "skipped", reason: "لا توجد ملفات منافسين لمراجعتها" });

  const drafts: Array<ProposalDraft & { id: string }> = [], errors: Array<{ name: string; error: string }> = [];
  let searches = 0, input = 0, output = 0;
  await pool(list, RESEARCH.concurrency, async c => {
    try {
      const r = await researchOne(call, buildResearchRequest({ name: c.name, company: c.company, whatItIs: c.what_it_is, ours: c.ours, since: c.since, today, current: c }));
      searches += r.searches; input += r.inputTokens; output += r.outputTokens;
      if (r.error) errors.push({ name: c.name, error: r.error });
      drafts.push(...toProposals(c, c.users, r.findings).map(d => ({ ...d, id: c.id })));
    } catch (e) {
      const err = e instanceof AiError ? e : anthropicError(e);
      if (!(e instanceof Anthropic.APIError)) console.error("competitor research", c.name, e);
      errors.push({ name: c.name, error: err.message });
    }
  });
  if (drafts.length) await query(`INSERT INTO competitor_profile_proposals(run_id, competitor_product_id, field, summary, proposed, sources)
    SELECT $1, x.cp, x.field, x.summary, x.proposed, x.sources FROM unnest($2::uuid[], $3::text[], $4::text[], $5::jsonb[], $6::jsonb[]) x(cp, field, summary, proposed, sources)
    ON CONFLICT (run_id, competitor_product_id, field) DO NOTHING`,
  [runId, drafts.map(d => d.id), drafts.map(d => d.field), drafts.map(d => d.summary), drafts.map(d => JSON.stringify(d.proposed)), drafts.map(d => JSON.stringify(d.sources))]);
  const failed = errors.length === list.length;
  const run = await finish(runId, {
    status: failed ? "failed" : "done", reason: failed ? errors[0].error : "", model: RESEARCH.model,
    competitors: list.length, proposals: drafts.length, searches, input, output, errors,
  });
  if (drafts.length) {
    await notify({ kind: "competitor_research", to: { group: "admins" }, url: "/sales?tab=competitors&view=proposals", entity: { type: "competitor_research_run", id: runId },
      message: `تحديثات مقترحة على ملفات المنافسين: ${drafts.length} — راجعها واعتمد ما يصح منها` });
  }
  return run;
}
