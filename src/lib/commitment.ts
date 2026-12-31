import { query } from "@/lib/db";
import { countedPlan, freeVisit, isDone, visitDay } from "@/lib/rep-metrics";
import { commitment, weeksAround, type CItem, type CVisit } from "@/lib/commitment-core";
import { riyadhToday } from "@/lib/riyadh-day";

/**
 * «الالتزام بالخطة» broken down per rep for plan items dated in [from, to] (rules in commitment-core): on the day, early,
 * made up later, unable, missed, not yet due, and the done visits outside the plan. `detail` adds every item and every
 * outside visit with the doctor's name, for the list behind each figure.
 */
export async function commitmentFor(from: string, to: string, opts: { repIds?: string[]; today?: string; detail?: boolean } = {}) {
  const { start, end } = weeksAround(from, to), reps = opts.repIds ?? null;
  const [items, visits] = await Promise.all([
    query<CItem>(`SELECT pi.id::text id, p.user_id::text rep_id, pi.doctor_id::text doctor_id, pi.planned_date::text "day", (l.visit_id IS NOT NULL) linked,
        CASE WHEN ${isDone("lv")} THEN ${visitDay("lv")}::text END link_day
      FROM plan_items pi JOIN plans p ON p.id=pi.plan_id LEFT JOIN plan_item_visits l ON l.plan_item_id=pi.id LEFT JOIN visits lv ON lv.id=l.visit_id
      WHERE ${countedPlan()} AND pi.planned_date BETWEEN $1::date AND $2::date AND ($3::uuid[] IS NULL OR p.user_id = ANY($3::uuid[]))`, [start, end, reps]),
    query<CVisit>(`SELECT v.id::text id, v.sales_rep_id::text rep_id, v.doctor_id::text doctor_id, ${visitDay()}::text "day", v.visited_at::text at, ${isDone()} done, (${freeVisit("v")}) free,
        EXISTS (SELECT 1 FROM plan_item_visits l JOIN plan_items pi ON pi.id=l.plan_item_id JOIN plans p ON p.id=pi.plan_id WHERE l.visit_id=v.id AND ${countedPlan()}) planned
      FROM visits v JOIN users u ON u.id=v.sales_rep_id AND u.role='sales_rep'
      WHERE ${visitDay()} BETWEEN $1::date AND $2::date AND ($3::uuid[] IS NULL OR v.sales_rep_id = ANY($3::uuid[]))`, [start, end, reps]),
  ]);
  const out = commitment(items.rows, visits.rows, opts.today ?? riyadhToday(), from, to);
  if (!opts.detail) return { from, to, reps: out.reps };
  const ids = [...new Set([...out.items, ...out.outside].map(x => x.doctor_id))];
  const names = new Map((ids.length ? (await query<{ id: string; name: string }>("SELECT id::text id, name FROM doctors WHERE id = ANY($1::uuid[])", [ids])).rows : []).map(d => [d.id, d.name]));
  return { from, to, reps: out.reps,
    items: out.items.map(i => ({ id: i.id, rep_id: i.rep_id, doctor_id: i.doctor_id, doctor: names.get(i.doctor_id) ?? "", day: i.day, fate: i.fate, visit_day: i.visit_day })),
    outside: out.outside.map(v => ({ id: v.id, rep_id: v.rep_id, doctor_id: v.doctor_id, doctor: names.get(v.doctor_id) ?? "", day: v.day })) };
}
