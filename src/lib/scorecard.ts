import { query, transaction } from "@/lib/db";
import { reviewsOf } from "@/lib/scorecard-review";
import { riyadhMonth } from "@/lib/riyadh-day";
import { activeReps } from "@/lib/reps";
import { salesPace } from "@/lib/smart";
import { monthDays, visitCounts, workDays } from "@/lib/rep-metrics";
import { UUID_RE } from "@/lib/fmt";
import { card, DEFAULT_RULES, ELEMENTS, type Card, type Rules } from "@/lib/scorecard-core";

/**
 * Loads «بطاقة أداء المندوب» for a month (see scorecard-core for the formula).
 *   sales      — the rep's Daftra sales of the month before VAT ÷ his month target (lib/smart, the one sales pace).
 *   visits     — done visits of the month ÷ (visits per working day × his working days: Sun–Thu without approved leave).
 *   collection — of the invoices that fall due in the month (invoice date + its term), the rep's part incl. VAT:
 *                what is no longer outstanding ÷ what fell due. Daftra gives each invoice's paid and open amounts, not
 *                the date of each payment, so this reads the invoices as they stand now; the approved card freezes it.
 * The running month is «جارٍ»: its ratios are against the whole month's targets and it cannot be approved.
 */
export * from "@/lib/scorecard-core";
export class ScorecardError extends Error { constructor(message: string, public status = 400) { super(message); } }

const lastDay = (m: string) => `${m}-${String(monthDays(m)).padStart(2, "0")}`;

/** The rules a month is scored with: the last version made in or before it. */
export async function loadRules(month: string = riyadhMonth()): Promise<Rules> {
  const r = await query<Rules>(`SELECT sales, visits, collection, daily_visits FROM rep_scorecard_rules
    WHERE valid_from <= $1::date ORDER BY valid_from DESC, set_at DESC, id DESC LIMIT 1`, [`${month}-01`]).catch(() => ({ rows: [] as Rules[] }));
  return r.rows[0] ? { ...DEFAULT_RULES, ...r.rows[0] } : { ...DEFAULT_RULES };
}
export type RulesVersion = Rules & { id: string; from: string; set_at: string; by: string | null };
export async function rulesHistory(): Promise<RulesVersion[]> {
  return (await query<RulesVersion>(`SELECT v.id::text id, to_char(v.valid_from,'YYYY-MM') "from", v.set_at, u.name by, v.sales, v.visits, v.collection, v.daily_visits
    FROM rep_scorecard_rules v LEFT JOIN users u ON u.id = v.set_by ORDER BY v.valid_from DESC, v.set_at DESC, v.id DESC LIMIT 50`)).rows;
}
/** The owner's new rules, from this month on; earlier months and approved cards keep theirs. */
export async function saveRules(r: Rules, actorId: string | null, month: string = riyadhMonth()) {
  await transaction(async c => {
    await c.query("INSERT INTO rep_scorecard_rules(valid_from, sales, visits, collection, daily_visits, set_by) VALUES($1::date,$2,$3,$4,$5,$6)", [`${month}-01`, r.sales, r.visits, r.collection, r.daily_visits, actorId]);
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'weights','scorecard','',$2)", [actorId, JSON.stringify({ from: month, ...r })]);
  });
  return month;
}

/** Per rep: what fell due in the month and how much of it is no longer outstanding (his part of each invoice, incl. VAT). */
export async function collectionRows(month: string, repIds: string[]) {
  if (!repIds.length) return [];
  return (await query<{ rep_id: string; due: number; collected: number; invoices: number }>(`
    SELECT s.rep_id::text rep_id, count(*)::int invoices,
      sum(g.gross * x.part)::float8 due, sum(GREATEST(0, g.gross - GREATEST(0, i.unpaid)) * x.part)::float8 collected
    FROM daftra_invoices i
    JOIN (SELECT invoice_id, rep_id, sum(value) v FROM daftra_sales_v WHERE rep_id = ANY($3::uuid[]) GROUP BY 1, 2) s ON s.invoice_id = i.id
    CROSS JOIN LATERAL (SELECT GREATEST(0, i.total - i.refund) AS gross) g
    CROSS JOIN LATERAL (SELECT COALESCE(LEAST(1, s.v / NULLIF(i.net * CASE WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END, 0)), 0) AS part) x
    WHERE i.payment_status <> 3 AND g.gross > 0 AND (i.invoice_date + COALESCE(i.due_days, 0)) BETWEEN $1::date AND $2::date
    GROUP BY 1`, [`${month}-01`, lastDay(month), repIds])).rows;
}

export type RepCard = Card & { rep_id: string; name: string; month: string; running: boolean; rules: Rules;
  approved: { at: string; by: string | null; cutoff_at: string } | null;
  /** the sales manager's review of the card before approval, if he made one */
  review?: { at: string; by: string | null; note: string } | null };

/** The cards of a month for every active rep (or one). An approved card is returned as it was frozen. */
export async function scorecards(month: string, today: string, repId?: string): Promise<{ month: string; rules: Rules; running: boolean; cards: RepCard[] }> {
  const running = month >= today.slice(0, 7), end = running ? today : lastDay(month);
  const rules = await loadRules(month);
  const reps = await activeReps(repId);
  const ids = reps.map(r => r.id);
  if (!ids.length || month > today.slice(0, 7)) return { month, rules, running, cards: [] };
  const [pace, vis, days, coll, frozen] = await Promise.all([
    salesPace(end, repId).catch(() => []), visitCounts(ids, `${month}-01`, end), workDays(ids, `${month}-01`, lastDay(month)), collectionRows(month, ids).catch(() => []),
    query<{ rep_id: string; card: RepCard; approved_at: string; cutoff_at: string; by: string | null }>(`SELECT c.rep_id::text rep_id, c.card, c.approved_at, c.cutoff_at, u.name by
      FROM rep_scorecards c LEFT JOIN users u ON u.id = c.approved_by WHERE c.month = $1::date AND c.rep_id = ANY($2::uuid[])`, [`${month}-01`, ids]),
  ]);
  const reviews = await reviewsOf(month, ids), reviewOf = (id: string) => { const r = reviews.find(x => x.rep_id === id); return r ? { at: r.at, by: r.by, note: r.note } : null; };
  const cards = reps.map(r => {
    const f = frozen.rows.find(x => x.rep_id === r.id);
    if (f) return { ...f.card, rep_id: r.id, name: r.name, month, running: false, approved: { at: f.approved_at, by: f.by, cutoff_at: f.cutoff_at }, review: reviewOf(r.id) };
    const s = pace.find(x => x.rep_id === r.id), v = vis.find(x => x.rep_id === r.id), d = days.find(x => x.rep_id === r.id), c = coll.find(x => x.rep_id === r.id);
    const built = card({
      sales: { actual: s ? Math.round(s.mtd) : 0, target: s?.target ? Math.round(s.target) : null },
      visits: { actual: v?.done ?? 0, target: d?.work ? d.work * rules.daily_visits : null },
      collection: { actual: c ? Math.round(c.collected) : null, target: c && c.due > 0 ? Math.round(c.due) : null },
    }, rules);
    return { ...built, rep_id: r.id, name: r.name, month, running, rules, approved: null, review: reviewOf(r.id) };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return { month, rules, running, cards };
}

/** The sales manager sees the collection ratio and points, never its amounts. */
export function withoutCollectionAmounts<T extends RepCard>(c: T): T {
  return { ...c, lines: { ...c.lines, collection: { ...c.lines.collection, actual: null, target: null } } };
}

type Actor = { id: string; role: string; manager?: boolean };
const owner = (a: Actor) => { if (a.role !== "admin" || a.manager) throw new ScorecardError("غير مسموح", 403); };

/** The owner approves a finished month's complete card: its figures, rules and the moment they were read are frozen. */
export async function approveCard(actor: Actor, repId: string, month: string, today: string, opts: { withoutReview?: boolean } = {}) {
  owner(actor);
  if (!UUID_RE.test(repId) || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new ScorecardError("طلب غير صحيح");
  if (month >= today.slice(0, 7)) throw new ScorecardError("لا تُعتمد بطاقة شهر لم ينتهِ");
  const c = (await scorecards(month, today, repId)).cards[0];
  if (!c) throw new ScorecardError("المندوب غير موجود", 404);
  if (c.approved) throw new ScorecardError("البطاقة معتمدة بالفعل", 409);
  if (!c.complete || c.score === null) throw new ScorecardError(`البطاقة غير مكتملة: لا يوجد هدف ${c.missing.map(k => ({ sales: "للمبيعات", visits: "للزيارات", collection: "للتحصيل" })[k]).join(" ولا ")}`);
  // the card goes to the owner after the sales manager reviewed it; approving without that is the owner's explicit choice
  if (!c.review && !opts.withoutReview) throw new ScorecardError("لم يراجع مدير المبيعات هذه البطاقة بعد. انتظر مراجعته أو اختر «اعتماد دون مراجعة المدير»", 409);
  if ((await query("SELECT 1 FROM rep_scorecard_objections WHERE rep_id=$1 AND month=$2::date AND status='open'", [repId, `${month}-01`]).catch(() => ({ rowCount: 0 }))).rowCount) throw new ScorecardError("على هذه البطاقة اعتراض مفتوح من المندوب. احسمه قبل الاعتماد", 409);
  await transaction(async db => {
    await db.query("INSERT INTO rep_scorecards(rep_id, month, score, card, approved_by) VALUES($1,$2::date,$3,$4,$5)", [repId, `${month}-01`, c.score, JSON.stringify({ lines: c.lines, score: c.score, complete: true, missing: [], rules: c.rules }), actor.id]);
    await db.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'approve','scorecard',$2,$3)", [actor.id, repId, JSON.stringify({ month, score: c.score, reviewed_by: c.review?.by ?? null, without_review: !c.review })]);
  });
  return c.score;
}

/** The owner reopens an approved card, with a reason; the card is computed again from the source. */
export async function reopenCard(actor: Actor, repId: string, month: string, reason: unknown) {
  owner(actor);
  const why = String(reason ?? "").trim().slice(0, 300);
  if (!UUID_RE.test(repId) || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new ScorecardError("طلب غير صحيح");
  if (why.length < 3) throw new ScorecardError("اكتب سبب إعادة الفتح");
  await transaction(async db => {
    const r = await db.query("DELETE FROM rep_scorecards WHERE rep_id=$1 AND month=$2::date RETURNING score", [repId, `${month}-01`]);
    if (!r.rowCount) throw new ScorecardError("البطاقة غير معتمدة", 404);
    await db.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'reopen','scorecard',$2,$3)", [actor.id, repId, JSON.stringify({ month, score: Number(r.rows[0].score), reason: why })]);
  });
}
export { ELEMENTS };
