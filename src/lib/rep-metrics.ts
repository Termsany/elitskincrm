import { query } from "@/lib/db";
import { FREQ_DEFAULT } from "@/lib/plan-week-core";
import { pausedSql } from "@/lib/doctor-pauses";
import { DONE_SQL } from "@/lib/visit-workflow";

/**
 * The one definition of a rep's numbers. Plans, the admin home, the morning summary, the reports, the score and the monthly report all read these.
 * - Done visit: completed or follow-up.
 * - Planned visit: an item of a plan the rep has sent (pending, approved or returned for changes). A draft is not a commitment yet and a
 *   rejected plan never was one; done when the rep made a done visit to that doctor in the item's Sun–Sat week.
 * - Coverage: every active, not paused doctor for every rep (no territory); the visits a doctor needs come from his class.
 * - Work day: Sun–Thu and not on approved leave; idle when it has no done visit and no office time.
 */
export const DONE = DONE_SQL;
export const isDone = (v = "v") => `${v}.status::text IN ${DONE}`;
export const visitDay = (v = "v") => `(${v}.visited_at AT TIME ZONE 'Asia/Riyadh')::date`;
/** SQL: the last done visit to doctor `doctor` (an SQL expression), by rep `rep` when given; NULL when none. The one "last visit" rule. */
export const lastVisitSql = (doctor: string, rep?: string) =>
  `(SELECT max(lv.visited_at) FROM visits lv WHERE lv.doctor_id=${doctor} AND ${isDone("lv")}${rep ? ` AND lv.sales_rep_id=${rep}` : ""})`;
export const countedPlan = (p = "p") => `${p}.status::text NOT IN ('rejected','draft')`;
const weekOf = (d: string) => `${d} - extract(dow FROM ${d})::int AND ${d} - extract(dow FROM ${d})::int + 6`;
/** SQL boolean, the rule before plan_item_visits: any done visit to the doctor in the item's Sun–Sat week (one visit could count for two items). Kept to show how much the figure moved. */
export const itemDoneLegacy = (pi = "pi", p = "p") => `EXISTS (SELECT 1 FROM visits dv WHERE dv.doctor_id=${pi}.doctor_id AND dv.sales_rep_id=${p}.user_id AND ${isDone("dv")}
    AND ${visitDay("dv")} BETWEEN ${weekOf(`${pi}.planned_date`)})`;
/** SQL: a done visit nobody linked to an item, and that no person unlinked (such a visit counts only when linked by hand). */
export const freeVisit = (v: string) => `${isDone(v)} AND NOT EXISTS (SELECT 1 FROM plan_item_visits fl WHERE fl.visit_id=${v}.id)
      AND NOT EXISTS (SELECT 1 FROM plan_item_visit_log fg WHERE fg.visit_id=${v}.id AND fg.action='unlink')`;
/**
 * SQL boolean: plan item `pi` (of plan `p`) is done. Every visit counts for one item only:
 *   - an item linked to a done visit (plan_item_visits, «المطابقة») is done;
 *   - an item with no link is done when a free done visit to the doctor exists in its Sun–Sat week, the free visits of
 *     that week answering the free items for that doctor in date order — two items need two visits.
 */
export const itemDone = (pi = "pi", p = "p") => `(EXISTS (SELECT 1 FROM plan_item_visits il JOIN visits iv ON iv.id=il.visit_id WHERE il.plan_item_id=${pi}.id AND ${isDone("iv")})
    OR (NOT EXISTS (SELECT 1 FROM plan_item_visits il WHERE il.plan_item_id=${pi}.id)
      AND (SELECT count(*) FROM visits dv WHERE dv.doctor_id=${pi}.doctor_id AND dv.sales_rep_id=${p}.user_id AND ${visitDay("dv")} BETWEEN ${weekOf(`${pi}.planned_date`)} AND ${freeVisit("dv")})
        > (SELECT count(*) FROM plan_items oi JOIN plans op ON op.id=oi.plan_id WHERE op.user_id=${p}.user_id AND ${countedPlan("op")} AND oi.doctor_id=${pi}.doctor_id AND oi.id<>${pi}.id
            AND oi.planned_date BETWEEN ${weekOf(`${pi}.planned_date`)} AND (oi.planned_date, oi.id) < (${pi}.planned_date, ${pi}.id)
            AND NOT EXISTS (SELECT 1 FROM plan_item_visits ol WHERE ol.plan_item_id=oi.id))))`;

/** Planned and done visits per rep for plan items dated in [from, to]. */
export async function planAdherence(from: string, to: string, repIds?: string[]) {
  return (await query<{ rep_id: string; planned: number; done: number; done_before: number }>(`SELECT p.user_id::text rep_id, count(*)::int planned, count(*) FILTER (WHERE ${itemDone()})::int done,
      count(*) FILTER (WHERE ${itemDoneLegacy()})::int done_before
    FROM plan_items pi JOIN plans p ON p.id=pi.plan_id
    WHERE ${countedPlan()} AND pi.planned_date BETWEEN $1::date AND $2::date ${repIds ? "AND p.user_id = ANY($3::uuid[])" : ""} GROUP BY 1`, repIds ? [from, to, repIds] : [from, to])).rows;
}

/** SQL boolean: visit `v` has a result — a follow-up date, a real note, an item or a presented product. The one «زيارة لها نتيجة» rule. */
export const hasResult = (v = "v") => `(${v}.follow_up_at IS NOT NULL OR length(btrim(COALESCE(${v}.notes,''))) >= 20
        OR EXISTS (SELECT 1 FROM visit_items i WHERE i.visit_id=${v}.id) OR EXISTS (SELECT 1 FROM visit_presented_products pp WHERE pp.visit_id=${v}.id))`;
/** Visits per rep in [from, to]: all, done, cancelled, productive (done with a result) and field days (days with a done visit). */
export async function visitCounts(repIds: string[], from: string, to: string) {
  if (!repIds.length) return [];
  return (await query<{ rep_id: string; total: number; done: number; cancelled: number; productive: number; days: number }>(`SELECT v.sales_rep_id::text rep_id, count(*)::int total,
      count(*) FILTER (WHERE ${isDone()})::int done, count(*) FILTER (WHERE v.status::text='cancelled')::int cancelled,
      count(*) FILTER (WHERE ${isDone()} AND ${hasResult()})::int productive,
      count(DISTINCT ${visitDay()}) FILTER (WHERE ${isDone()})::int days
    FROM visits v WHERE v.sales_rep_id = ANY($1::uuid[]) AND ${visitDay()} BETWEEN $2::date AND $3::date GROUP BY 1`, [repIds, from, to])).rows;
}

/** Work days per rep in [from, to] and the idle ones among them. */
export async function workDays(repIds: string[], from: string, to: string) {
  if (!repIds.length || from > to) return [];
  return (await query<{ rep_id: string; work: number; idle: number }>(`SELECT u.id::text rep_id, count(*)::int work,
      count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM visits v WHERE v.sales_rep_id=u.id AND ${isDone()} AND ${visitDay()}=g.d::date)
        AND NOT EXISTS (SELECT 1 FROM office_time o WHERE o.user_id=u.id AND o.day=g.d::date))::int idle
    FROM unnest($1::uuid[]) u(id) CROSS JOIN generate_series($2::date, $3::date, interval '1 day') g(d)
    WHERE extract(dow FROM g.d) NOT IN (5, 6)
      AND NOT EXISTS (SELECT 1 FROM service_requests r WHERE r.requester_id=u.id AND r.kind='leave' AND r.status IN ('approved','completed','closed') AND g.d::date BETWEEN r.start_date AND r.end_date)
    GROUP BY 1`, [repIds, from, to])).rows;
}

export const monthDays = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
/** Share of the month already behind us (counts today), for prorating the visits a doctor needs. */
export const monthFrac = (today: string, month = today.slice(0, 7)) => month < today.slice(0, 7) ? 1 : month > today.slice(0, 7) ? 0 : Number(today.slice(8, 10)) / monthDays(month);

/** Visits a month each class needs from every rep (admin-editable, A4/B2/C1 by default). */
export async function frequencies(): Promise<Record<string, number>> {
  const r = await query<{ classification: string; visits_per_month: number }>("SELECT classification, visits_per_month FROM plan_frequencies").catch(() => ({ rows: [] }));
  const f = { ...FREQ_DEFAULT }; for (const x of r.rows) f[String(x.classification).toUpperCase()] = Number(x.visits_per_month);
  return f;
}

/** Per rep and doctor: the doctor's class and the rep's done visits to him in the month up to `end`. */
export async function coverageRows(repIds: string[], month: string, end: string) {
  if (!repIds.length) return [];
  const m1 = `${month}-01`;
  return (await query<{ rep_id: string; city: string; doctor_id: string; cls: string | null; n: number }>(`
    WITH v AS (SELECT sales_rep_id rep_id, doctor_id, count(*)::int n FROM visits v WHERE sales_rep_id = ANY($1::uuid[]) AND ${isDone()}
      AND ${visitDay()} BETWEEN $2::date AND $3::date GROUP BY 1, 2)
    SELECT u.id rep_id, btrim(COALESCE(d.city,'')) city, d.id doctor_id, NULLIF(upper(d.classification),'') cls, COALESCE(v.n, 0) n
    FROM unnest($1::uuid[]) u(id) JOIN doctors d ON d.status='active' AND NOT ${pausedSql("u.id", "d.id", "$2::date")}
    LEFT JOIN v ON v.rep_id=u.id AND v.doctor_id=d.id`, [repIds, m1, end])).rows;
}
