import { query, transaction } from "@/lib/db";
import { riyadhMonth } from "@/lib/riyadh-day";
import { activeReps } from "@/lib/reps";
import { salesPace } from "@/lib/smart";
import { addDays } from "@/lib/fmt";
import { coverageRows, frequencies, monthDays, monthFrac, planAdherence, visitCounts, workDays } from "@/lib/rep-metrics";
import { need } from "@/lib/plan-week-core";

import { DEFAULT_WEIGHTS, parts, score, type Raw, type Weights } from "@/lib/rep-score-core";

/** Loads the numbers behind the monthly rep score (see rep-score-core for the formula). */
export * from "@/lib/rep-score-core";

/**
 * The weights a month is scored with: the last version made in or before it (rep_score_weight_versions). A change of
 * weights applies from the month it is made in, so the months before it keep their score. No month = this month.
 */
export async function loadWeights(month: string = riyadhMonth()): Promise<Weights> {
  const v = await query<Weights>(`SELECT plan, coverage, sales, quality, discipline FROM rep_score_weight_versions
    WHERE valid_from <= $1::date ORDER BY valid_from DESC, set_at DESC, id DESC LIMIT 1`, [`${month}-01`]).catch(() => ({ rows: [] as Weights[] }));
  if (v.rows[0]) return { ...DEFAULT_WEIGHTS, ...v.rows[0] };
  const r = await query<Weights>("SELECT plan, coverage, sales, quality, discipline FROM rep_score_weights WHERE id=1").catch(() => ({ rows: [] as Weights[] }));
  return r.rows[0] ? { ...DEFAULT_WEIGHTS, ...r.rows[0] } : { ...DEFAULT_WEIGHTS };
}

export type WeightVersion = Weights & { id: string; from: string; set_at: string; by: string | null };
/** Every change of the weights, newest first: the month it applies from, when it was made and by whom. */
export async function weightHistory(): Promise<WeightVersion[]> {
  const r = await query<WeightVersion>(`SELECT v.id::text id, to_char(v.valid_from,'YYYY-MM') "from", v.set_at, u.name by, v.plan, v.coverage, v.sales, v.quality, v.discipline
    FROM rep_score_weight_versions v LEFT JOIN users u ON u.id = v.set_by ORDER BY v.valid_from DESC, v.set_at DESC, v.id DESC LIMIT 50`);
  return r.rows;
}
/** The owner's new weights, from this month on. The earlier versions stay, and so do the scores of the months before. */
export async function saveWeights(w: Weights, actorId: string | null, month: string = riyadhMonth()) {
  await transaction(async c => {
    await c.query("INSERT INTO rep_score_weight_versions(valid_from, plan, coverage, sales, quality, discipline, set_by) VALUES($1::date,$2,$3,$4,$5,$6,$7)",
      [`${month}-01`, w.plan, w.coverage, w.sales, w.quality, w.discipline, actorId]);
    await c.query(`INSERT INTO rep_score_weights(id, plan, coverage, sales, quality, discipline, updated_at) VALUES(1,$1,$2,$3,$4,$5,now())
      ON CONFLICT (id) DO UPDATE SET plan=$1, coverage=$2, sales=$3, quality=$4, discipline=$5, updated_at=now()`, [w.plan, w.coverage, w.sales, w.quality, w.discipline]);
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'weights','rep_score','',$2)", [actorId, JSON.stringify({ from: month, ...w })]);
  });
  return month;
}

const lastDay = (m: string) => `${m}-${String(monthDays(m)).padStart(2, "0")}`;
export const prevMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 2, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };

/** Raw numbers for every active rep (or one) for a month, up to today when it is the current month. */
export async function rawScores(month: string, today: string, repId?: string): Promise<Array<{ rep_id: string; name: string; raw: Raw }>> {
  if (month > today.slice(0, 7)) return [];
  const m1 = `${month}-01`, end = month === today.slice(0, 7) ? today : lastDay(month);
  // a planned visit only counts once its day has passed (or it was already done)
  const cut = month === today.slice(0, 7) ? addDays(today, -1) : end;
  const reps = await activeReps(repId);
  if (!reps.length) return [];
  const ids = reps.map(r => r.id);
  const [plan, vis, days, pace, cov, freq] = await Promise.all([
    planAdherence(m1, cut, ids), visitCounts(ids, m1, end), workDays(ids, m1, cut).catch(() => []),
    salesPace(end, repId).catch(() => []), coverageRows(ids, month, end), frequencies(),
  ]);
  const frac = monthFrac(end, month);
  return reps.map(r => {
    const p = plan.find(x => x.rep_id === r.id), v = vis.find(x => x.rep_id === r.id), d = days.find(x => x.rep_id === r.id), s = pace.find(x => x.rep_id === r.id);
    let required = 0, covered = 0, aRequired = 0, aCovered = 0;
    for (const c of cov) {
      if (c.rep_id !== r.id) continue;
      const n = need(c.cls, freq), req = n * frac, got = Math.min(c.n, Math.ceil(req));
      required += req; covered += got; if (c.cls === "A") { aRequired += req; aCovered += got; }
    }
    const day = Number(end.slice(8, 10)), target = s?.target || 0;
    return { rep_id: r.id, name: r.name, raw: {
      planned: p?.planned || 0, planDone: p?.done || 0, required: Math.round(required * 10) / 10, covered, aRequired: Math.round(aRequired * 10) / 10, aCovered,
      target, expected: target * day / monthDays(month), mtd: s?.mtd || 0,
      completed: v?.done || 0, productive: v?.productive || 0, total: v?.total || 0, cancelled: v?.cancelled || 0, workDays: d?.work || 0, idleDays: d?.idle || 0,
    } };
  });
}

/** Scores for a month with last month's score next to each rep (for the trend). */
export async function repScores(month: string, today: string, repId?: string) {
  // each month is scored with the weights in effect in it, so last month's score here is the one it was given then
  const [w, wPrev, now, prev] = await Promise.all([loadWeights(month), loadWeights(prevMonth(month)), rawScores(month, today, repId), rawScores(prevMonth(month), today, repId)]);
  const rows = now.map(x => {
    const p = parts(x.raw), s = score(p, w), pr = prev.find(y => y.rep_id === x.rep_id);
    return { rep_id: x.rep_id, name: x.name, raw: x.raw, parts: p, ...s, prev: pr ? score(parts(pr.raw), wPrev).score : null };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return { month, weights: w, rows };
}
export type RepScores = Awaited<ReturnType<typeof repScores>>;
