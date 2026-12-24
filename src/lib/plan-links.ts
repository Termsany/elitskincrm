import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { countedPlan, hasResult, isDone, planAdherence, visitDay } from "@/lib/rep-metrics";
import { enrichedVisits, QUALITY_RULES_VERSION } from "@/lib/visit-intel";
import { UUID_RE } from "@/lib/fmt";

/**
 * «المطابقة»: which visit answered which plan item (plan_item_visits; one visit per item, one item per visit).
 *
 * Automatic: a done visit is linked to the rep's item for that doctor planned on the visit's day when that is the only
 * such item and the item has no other such visit. Everything else is a person's decision, with a reason:
 *   suggest   — one free item of the rep for that doctor in the visit's week (Sun–Sat), on another day
 *   conflict  — more than one free item could take the visit, or two visits compete for one item
 *   unplanned — no item at all
 *   missed    — an item whose day has passed with no visit that could take it
 * Plan adherence (rep-metrics.itemDone) reads the link: a linked item is done, and a free visit answers one free item only.
 */
export class LinkError extends Error { constructor(message: string, public status = 400) { super(message); } }
type Db = Pick<PoolClient, "query">;
export type MatchStatus = "linked" | "suggest" | "conflict" | "unplanned" | "missed";

/** Pure, exported for tests: what an unlinked done visit is, from the free items that could take it and the visits that compete for them. */
export function matchStatus(candidates: Array<{ same_day: boolean; rivals: number }>): Exclude<MatchStatus, "linked" | "missed"> {
  if (!candidates.length) return "unplanned";
  if (candidates.length > 1 || candidates[0].rivals > 0) return "conflict";
  return "suggest";
}

/** Links every free done visit that has exactly one same-day item (and is that item's only visit). `visitId` limits it to one visit. Returns the number linked. */
export async function autoLink(db: Db, visitId: string | null = null): Promise<number> {
  const r = await db.query(`
    WITH c AS (
      SELECT v.id visit_id, pi.id item_id, count(*) OVER (PARTITION BY v.id) per_visit, count(*) OVER (PARTITION BY pi.id) per_item
      FROM visits v
      JOIN plan_items pi ON pi.doctor_id = v.doctor_id AND pi.planned_date = ${visitDay("v")}
      JOIN plans p ON p.id = pi.plan_id AND p.user_id = v.sales_rep_id AND ${countedPlan("p")}
      WHERE ${isDone("v")} AND NOT EXISTS (SELECT 1 FROM plan_item_visits l WHERE l.plan_item_id = pi.id)
        -- every visit of that rep, doctor and day is counted, so a second visit to the same doctor makes it a person's choice
        AND NOT EXISTS (SELECT 1 FROM plan_item_visits l WHERE l.visit_id = v.id)
        -- a link a person removed is not made again behind his back
        AND NOT EXISTS (SELECT 1 FROM plan_item_visit_log g WHERE g.visit_id = v.id AND g.action = 'unlink')
    ), ins AS (
      INSERT INTO plan_item_visits(plan_item_id, visit_id, source)
      SELECT item_id, visit_id, 'auto' FROM c WHERE per_visit = 1 AND per_item = 1 AND ($1::uuid IS NULL OR visit_id = $1)
      ON CONFLICT DO NOTHING RETURNING plan_item_id, visit_id
    )
    INSERT INTO plan_item_visit_log(action, plan_item_id, visit_id, source) SELECT 'link', plan_item_id, visit_id, 'auto' FROM ins`, [visitId]);
  return r.rowCount ?? 0;
}

type Actor = { id: string; role: string };
const cleanReason = (reason: unknown) => { const r = String(reason ?? "").trim().slice(0, 300); if (r.length < 3) throw new LinkError("اكتب سبب الربط أو فكّه"); return r; };

/** Links a visit to a plan item by hand: same rep and doctor, both free, with a reason. */
export async function linkVisit(actor: Actor, visitId: string, itemId: string, reason: unknown) {
  if (actor.role !== "admin") throw new LinkError("غير مسموح", 403);
  if (!UUID_RE.test(visitId) || !UUID_RE.test(itemId)) throw new LinkError("طلب غير صحيح");
  const why = cleanReason(reason);
  await transaction(async c => {
    const v = (await c.query(`SELECT v.sales_rep_id::text rep, v.doctor_id::text doctor, ${isDone("v")} done FROM visits v WHERE v.id=$1 FOR UPDATE`, [visitId])).rows[0] as { rep: string; doctor: string; done: boolean } | undefined;
    const i = (await c.query(`SELECT p.user_id::text rep, pi.doctor_id::text doctor, ${countedPlan("p")} counted FROM plan_items pi JOIN plans p ON p.id=pi.plan_id WHERE pi.id=$1 FOR UPDATE OF pi`, [itemId])).rows[0] as { rep: string; doctor: string; counted: boolean } | undefined;
    if (!v || !i) throw new LinkError("الزيارة أو بند الخطة غير موجود", 404);
    if (!v.done) throw new LinkError("لا تُربط إلا زيارة تمّت");
    if (!i.counted) throw new LinkError("البند في خطة مرفوضة");
    if (v.rep !== i.rep || v.doctor !== i.doctor) throw new LinkError("الزيارة والبند ليسا للمندوب والطبيب نفسيهما");
    if ((await c.query("SELECT 1 FROM plan_item_visits WHERE visit_id=$1 OR plan_item_id=$2", [visitId, itemId])).rowCount) throw new LinkError("الزيارة أو البند مربوط بالفعل — فُكّ الربط أولًا", 409);
    await c.query("INSERT INTO plan_item_visits(plan_item_id, visit_id, source, reason, linked_by) VALUES($1,$2,'manual',$3,$4)", [itemId, visitId, why, actor.id]);
    await c.query("INSERT INTO plan_item_visit_log(action, plan_item_id, visit_id, source, reason, actor_id) VALUES('link',$1,$2,'manual',$3,$4)", [itemId, visitId, why, actor.id]);
  });
}

/** Removes a visit's link, with a reason. From then on the visit is matched by hand: autoLink leaves it alone. */
export async function unlinkVisit(actor: Actor, visitId: string, reason: unknown) {
  if (actor.role !== "admin") throw new LinkError("غير مسموح", 403);
  if (!UUID_RE.test(visitId)) throw new LinkError("طلب غير صحيح");
  const why = cleanReason(reason);
  await transaction(async c => {
    const l = (await c.query("DELETE FROM plan_item_visits WHERE visit_id=$1 RETURNING plan_item_id::text item, source", [visitId])).rows[0] as { item: string; source: string } | undefined;
    if (!l) throw new LinkError("الزيارة غير مربوطة", 404);
    await c.query("INSERT INTO plan_item_visit_log(action, plan_item_id, visit_id, source, reason, actor_id) VALUES('unlink',$1,$2,$3,$4,$5)", [l.item, visitId, l.source, why, actor.id]);
  });
}

export type RecRow = {
  key: string; status: MatchStatus; rep_id: string; rep: string; doctor_id: string; doctor: string; clinic: string; city: string;
  visit: { id: string; day: string; hm: string; result: boolean; quality: number | null } | null;
  item: { id: string; day: string; source: "auto" | "manual"; reason: string } | null;
  candidates: Array<{ id: string; day: string; same_day: boolean; rivals: number }>;
};
export type RecFilter = { from: string; to: string; repId?: string | null; status?: string | null };

/** The matching screen for a period: every done visit and every missed item, and the two figures above them. */
export async function reconciliation(f: RecFilter, today: string) {
  const rep = f.repId && UUID_RE.test(f.repId) ? f.repId : null;
  // visits made before the link existed, or saved while the app was offline, are linked here by the same rule
  await autoLinkSafe();
  const [visits, missed, scored] = await Promise.all([
    query<{ id: string; day: string; hm: string; rep_id: string; rep: string; doctor_id: string; doctor: string; clinic: string; city: string; result: boolean;
      item_id: string | null; item_day: string | null; source: "auto" | "manual" | null; reason: string | null;
      candidates: Array<{ id: string; day: string; same_day: boolean; rivals: number }> }>(`
      SELECT v.id::text id, ${visitDay("v")}::text AS day, to_char(v.visited_at AT TIME ZONE 'Asia/Riyadh','HH24:MI') hm, v.sales_rep_id::text rep_id, u.name rep,
        d.id::text doctor_id, d.name doctor, COALESCE(d.clinic_name,'') clinic, COALESCE(d.city,'') city, ${hasResult("v")} result,
        l.plan_item_id::text item_id, li.planned_date::text item_day, l.source, l.reason,
        CASE WHEN l.visit_id IS NOT NULL THEN '[]'::json ELSE COALESCE((
          SELECT json_agg(json_build_object('id', pi.id, 'day', pi.planned_date::text, 'same_day', pi.planned_date = ${visitDay("v")},
              'rivals', (SELECT count(*) FROM visits o WHERE o.id <> v.id AND o.sales_rep_id = v.sales_rep_id AND o.doctor_id = v.doctor_id AND ${isDone("o")}
                  AND NOT EXISTS (SELECT 1 FROM plan_item_visits x WHERE x.visit_id = o.id)
                  AND ${visitDay("o")} BETWEEN pi.planned_date - extract(dow FROM pi.planned_date)::int AND pi.planned_date - extract(dow FROM pi.planned_date)::int + 6)) ORDER BY pi.planned_date)
          FROM plan_items pi JOIN plans p ON p.id = pi.plan_id AND p.user_id = v.sales_rep_id AND ${countedPlan("p")}
          WHERE pi.doctor_id = v.doctor_id AND NOT EXISTS (SELECT 1 FROM plan_item_visits x WHERE x.plan_item_id = pi.id)
            AND pi.planned_date BETWEEN ${visitDay("v")} - extract(dow FROM ${visitDay("v")})::int AND ${visitDay("v")} - extract(dow FROM ${visitDay("v")})::int + 6), '[]'::json) END candidates
      FROM visits v JOIN users u ON u.id = v.sales_rep_id JOIN doctors d ON d.id = v.doctor_id
      LEFT JOIN plan_item_visits l ON l.visit_id = v.id LEFT JOIN plan_items li ON li.id = l.plan_item_id
      WHERE ${isDone("v")} AND ${visitDay("v")} BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR v.sales_rep_id = $3)
      ORDER BY v.visited_at DESC LIMIT 2000`, [f.from, f.to, rep]),
    query<{ id: string; day: string; rep_id: string; rep: string; doctor_id: string; doctor: string; clinic: string; city: string }>(`
      SELECT pi.id::text id, pi.planned_date::text AS day, p.user_id::text rep_id, u.name rep, d.id::text doctor_id, d.name doctor, COALESCE(d.clinic_name,'') clinic, COALESCE(d.city,'') city
      FROM plan_items pi JOIN plans p ON p.id = pi.plan_id AND ${countedPlan("p")} JOIN users u ON u.id = p.user_id JOIN doctors d ON d.id = pi.doctor_id
      WHERE pi.planned_date BETWEEN $1::date AND $2::date AND pi.planned_date < $4::date AND ($3::uuid IS NULL OR p.user_id = $3)
        AND NOT EXISTS (SELECT 1 FROM plan_item_visits x WHERE x.plan_item_id = pi.id)
        AND NOT EXISTS (SELECT 1 FROM visits o WHERE o.sales_rep_id = p.user_id AND o.doctor_id = pi.doctor_id AND ${isDone("o")}
          AND NOT EXISTS (SELECT 1 FROM plan_item_visits x WHERE x.visit_id = o.id)
          AND ${visitDay("o")} BETWEEN pi.planned_date - extract(dow FROM pi.planned_date)::int AND pi.planned_date - extract(dow FROM pi.planned_date)::int + 6)
      ORDER BY pi.planned_date DESC LIMIT 2000`, [f.from, f.to, rep, today]),
    enrichedVisits({ from: f.from, to: f.to, repId: rep ?? undefined, status: "active" }).catch(() => []),
  ]);
  // plan adherence of the items due in the period, and what the rule before the link gave (one visit could count for two items)
  const adh = (await planAdherence(f.from, f.to < today ? f.to : today, rep ? [rep] : undefined)).reduce((t, r) => ({ planned: t.planned + r.planned, done: t.done + r.done, before: t.before + r.done_before }), { planned: 0, done: 0, before: 0 });
  const quality = new Map(scored.map(v => [v.id, v.score]));
  const rows: RecRow[] = [
    ...visits.rows.map(v => ({
      key: `v:${v.id}`, status: v.item_id ? "linked" as const : matchStatus(v.candidates), rep_id: v.rep_id, rep: v.rep, doctor_id: v.doctor_id, doctor: v.doctor, clinic: v.clinic, city: v.city,
      visit: { id: v.id, day: v.day, hm: v.hm, result: v.result, quality: quality.get(v.id) ?? null },
      item: v.item_id ? { id: v.item_id, day: v.item_day!, source: v.source!, reason: v.reason || "" } : null, candidates: v.candidates,
    })),
    ...missed.rows.map(i => ({ key: `i:${i.id}`, status: "missed" as const, rep_id: i.rep_id, rep: i.rep, doctor_id: i.doctor_id, doctor: i.doctor, clinic: i.clinic, city: i.city,
      visit: null, item: { id: i.id, day: i.day, source: "auto" as const, reason: "" }, candidates: [] })),
  ];
  const done = visits.rows.length, withResult = visits.rows.filter(v => v.result).length;
  const scores = visits.rows.map(v => quality.get(v.id)).filter((x): x is number => typeof x === "number");
  const counts = { linked: 0, suggest: 0, conflict: 0, unplanned: 0, missed: 0 } as Record<MatchStatus, number>;
  for (const r of rows) counts[r.status]++;
  return {
    from: f.from, to: f.to, rules: QUALITY_RULES_VERSION, counts,
    adherence: { ...adh, pct: adh.planned ? Math.round(adh.done / adh.planned * 100) : null, pct_before: adh.planned ? Math.round(adh.before / adh.planned * 100) : null },
    // two separate figures: how many visits have a result, and how good the visits are
    visits: done, withResult, completeness: done ? Math.round(withResult / done * 100) : null,
    quality: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    rows: f.status && f.status in counts ? rows.filter(r => r.status === f.status) : rows,
  };
}

/** autoLink on the pool; a failure here never hides the screen. */
async function autoLinkSafe() { try { await autoLink({ query: query as Db["query"] }); } catch (e) { console.error("plan link", e); } }
