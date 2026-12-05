import { officeByDay } from "@/lib/office-time";
import { query } from "@/lib/db";
import { rankedDoctors } from "@/lib/doctor-suggest";
import type { ClinicBalance } from "@/lib/clinic-balances";
import { classProgress, dueDoctors, excusedIds, fullWeek, isClosedDay, itemState, need, pace, planChecks, type ItemState } from "@/lib/plan-week-core";
import { openedDays, requestWhat } from "@/lib/plan-changes";
import { coverageRows, frequencies } from "@/lib/territory";

/**
 * Weekly plan data: one rep's week (visits with their state, opened Fri/Sat, pace, the doctors he still owes this month),
 * and the admin's team board built from the same numbers. "Done" everywhere = a completed or follow-up visit by that rep.
 */
export type WeekItem = { id: string; date: string; plan_id: string; plan_status: string; doctor_id: string; doctor: string; clinic: string; city: string; cls: string | null; phone: string;
  product: string | null; done_at: string | null; done_on: string | null; pending_change: boolean; state: ItemState; reason: string; tone: string; excused: boolean };

/** Visits (completed / follow-up) the rep made to each doctor this month up to `today`. */
export async function monthDone(repId: string, month: string, today: string): Promise<Map<string, number>> {
  const r = await query<{ doctor_id: string; n: number }>(`SELECT doctor_id, count(*)::int n FROM visits WHERE sales_rep_id=$1 AND status::text IN ('completed','follow_up')
    AND (visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $2::date AND LEAST($3::date, ($2::date + interval '1 month' - interval '1 day')::date) GROUP BY 1`, [repId, `${month}-01`, today]);
  return new Map(r.rows.map(x => [x.doctor_id, x.n]));
}
/** The month a week's requirement is counted in: this month, or the week's own month when it starts later. */
const weekMonth = (start: string, today: string) => (start > today ? start : today).slice(0, 7);

const ITEMS_SQL = `SELECT pi.id, pi.planned_date::text date, pi.plan_id, p.status::text plan_status, d.id doctor_id, d.name doctor, COALESCE(d.clinic_name,'') clinic, COALESCE(d.city,'') city,
    NULLIF(upper(d.classification),'') cls, COALESCE(d.phone,'') phone, pr.name product,
    (SELECT to_char(min(v.visited_at) AT TIME ZONE 'Asia/Riyadh', 'HH24:MI') FROM visits v WHERE v.doctor_id=pi.doctor_id AND v.sales_rep_id=p.user_id AND v.status::text IN ('completed','follow_up')
      AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date=pi.planned_date) done_at,
    (SELECT max((v.visited_at AT TIME ZONE 'Asia/Riyadh')::date)::text FROM visits v WHERE v.doctor_id=pi.doctor_id AND v.sales_rep_id=p.user_id AND v.status::text IN ('completed','follow_up')
      AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $2::date AND $3::date) done_on,
    EXISTS (SELECT 1 FROM plan_edit_requests r WHERE r.plan_id=p.id AND r.status='pending' AND (r.proposed_items @> jsonb_build_array(jsonb_build_object('item_id', pi.id::text)) OR r.proposed_items @> '[{"op":"replace"}]'::jsonb)) pending_change
  FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN doctors d ON d.id=pi.doctor_id LEFT JOIN products pr ON pr.id=pi.product_id
  WHERE p.user_id=$1 AND p.status::text<>'rejected' AND pi.planned_date BETWEEN $2::date AND $3::date
  ORDER BY pi.planned_date, COALESCE(d.city,''), COALESCE(d.clinic_name,''), pi.sort_order`;

/**
 * One rep's week (Sun–Sat). `light` skips the doctor ranking (reasons, due list, class progress) for the team board.
 */
export async function repWeek(repId: string, start: string, today: string, opts: { balances?: ClinicBalance[]; light?: boolean } = {}) {
  const week = fullWeek(start), end = week[6];
  const [plans, items, visits, opened, office, requests] = await Promise.all([
    query<{ id: string; status: string; period: string; ps: string; pe: string; admin_note: string | null }>(`SELECT id, status::text status, period::text period, period_start::text ps, period_end::text pe, admin_note
      FROM plans WHERE user_id=$1 AND status::text<>'rejected' AND period_start<=$3::date AND period_end>=$2::date ORDER BY period_start`, [repId, start, end]),
    query<Omit<WeekItem, "state" | "reason" | "tone" | "excused">>(ITEMS_SQL, [repId, start, end]),
    query<{ doctor_id: string; day: string; status: string }>(`SELECT v.doctor_id, (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text AS day, v.status::text status FROM visits v
      WHERE v.sales_rep_id=$1 AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $2::date AND $3::date`, [repId, start, end]),
    openedDays(repId, start, end),
    officeByDay(repId, start, end),
    query<{ id: string; plan_id: string; proposed_items: Array<Record<string, unknown>> }>(`SELECT r.id, r.plan_id, r.proposed_items FROM plan_edit_requests r JOIN plans p ON p.id=r.plan_id
      WHERE p.user_id=$1 AND r.status='pending' AND p.period_start<=$3::date AND p.period_end>=$2::date ORDER BY r.created_at`, [repId, start, end]),
  ]);
  const ranked = opts.light ? [] : await rankedDoctors(repId, today, opts.balances);
  const prio = new Map(ranked.map(d => [d.id, d.prio]));
  const list: WeekItem[] = items.rows.map(i => {
    const p = prio.get(i.doctor_id);
    return { ...i, state: itemState(i.date, today, !!i.done_at || !!i.done_on), reason: p?.reason || "", tone: p?.tone || "slate", excused: false };
  });
  const exc = excusedIds(list.map(i => ({ id: i.id, date: i.date, done: i.state === "done" })), office, today);
  for (const i of list) i.excused = exc.has(i.id);
  const planned = new Set(list.map(i => `${i.doctor_id}:${i.date}`)), inWeek = new Set(list.map(i => i.doctor_id));
  const completed = visits.rows.filter(v => v.status === "completed" || v.status === "follow_up");
  const unplanned = completed.filter(v => !planned.has(`${v.doctor_id}:${v.day}`) && !inWeek.has(v.doctor_id)).length;
  const sp = pace(list.map(i => ({ date: i.date, done: i.state === "done", excused: i.excused })), today);
  const aItems = list.filter(i => i.cls === "A");
  const open = new Set(opened);
  const days = week.map(date => {
    const its = list.filter(i => i.date === date);
    return { date, closed: isClosedDay(date) && !open.has(date), opened: open.has(date), count: its.length, done: its.filter(i => i.state === "done").length,
      office: office[date] || 0, cities: [...new Set(its.map(i => i.city.trim()).filter(Boolean))] };
  });
  const kpi = { ...sp, officeMin: Object.values(office).reduce((a, b) => a + b, 0), unplanned,
    aPlanned: new Set(aItems.map(i => i.doctor_id)).size, aDone: new Set(aItems.filter(i => i.state === "done").map(i => i.doctor_id)).size };
  const reqs = requests.rows.map(r => ({ id: r.id, plan_id: r.plan_id, what: requestWhat(r.proposed_items || []) }));
  if (opts.light) return { start, end, today, days, plans: plans.rows, items: list, requests: reqs, kpi, classes: [], due: [] };
  const [freq, done] = await Promise.all([frequencies(), monthDone(repId, weekMonth(start, today), today)]);
  const plannedOn = new Map<string, string>(); for (const i of list) if (!plannedOn.has(i.doctor_id) && i.state !== "done") plannedOn.set(i.doctor_id, i.date);
  return { start, end, today, days, plans: plans.rows, items: list, requests: reqs, kpi, classes: classProgress(ranked, done, freq), due: dueDoctors(ranked, done, freq, plannedOn) };
}
export type RepWeek = Awaited<ReturnType<typeof repWeek>>;

/** Admin board: every active rep's week (today and each day's achievement), plans waiting for a decision with review checks, and change requests. */
export async function teamWeek(start: string, today: string) {
  const end = fullWeek(start)[6];
  const reps = (await query<{ id: string; name: string }>(`SELECT id, name FROM users WHERE role='sales_rep' AND active ORDER BY name`)).rows;
  const [weeks, freq, cov] = await Promise.all([
    Promise.all(reps.map(r => repWeek(r.id, start, today, { light: true }).then(w => ({ rep: r, w })))),
    frequencies(),
    coverageRows(reps.map(r => r.id), weekMonth(start, today), today),
  ]);
  const status = (ps: Array<{ status: string }>) => !ps.length ? "none" : ["pending", "needs_revision", "draft", "approved"].find(s => ps.some(p => p.status === s)) || "approved";
  const board = weeks.map(({ rep, w }) => {
    const td = w.days.find(d => d.date === today);
    return { id: rep.id, name: rep.name, status: status(w.plans), planned: w.kpi.planned, done: w.kpi.done, rate: w.kpi.rate, label: w.kpi.label, missed: w.kpi.missed,
      today: td && !td.closed ? { planned: td.count, done: td.done } : null,
      days: w.days.filter(d => !d.closed || d.count > 0).map(d => ({ date: d.date, planned: d.count, done: d.done, opened: d.opened })),
      plan: w.plans.find(p => p.status === "pending") || w.plans.find(p => p.status === "needs_revision") || w.plans[0] || null, requests: w.requests.length };
  });
  // review chips for plans waiting for approval: A doctors the rep still owes this month vs. A doctors in the plan
  const pend = (await query<{ id: string; user_id: string; name: string; ps: string; pe: string; period: string; created_at: string }>(`SELECT p.id, p.user_id, u.name, p.period_start::text ps, p.period_end::text pe, p.period::text period, p.created_at
    FROM plans p JOIN users u ON u.id=p.user_id WHERE p.status='pending' ORDER BY p.created_at`)).rows;
  const pendItems = pend.length ? (await query<{ plan_id: string; doctor_id: string; date: string; cls: string | null }>(`SELECT pi.plan_id, pi.doctor_id, pi.planned_date::text date, NULLIF(upper(d.classification),'') cls
    FROM plan_items pi JOIN doctors d ON d.id=pi.doctor_id WHERE pi.plan_id = ANY($1::uuid[])`, [pend.map(p => p.id)])).rows : [];
  const aOwed = (repId: string) => cov.filter(c => c.rep_id === repId && c.cls === "A" && c.n < need("A", freq)).length;
  const plansPending = pend.map(p => {
    const its = pendItems.filter(i => i.plan_id === p.id);
    const pDays = fullWeek(p.ps).filter(d => d <= p.pe && (!isClosedDay(d) || its.some(i => i.date === d)));
    return { ...p, visits: its.length, checks: planChecks(its, p.period === "daily" ? [p.ps] : pDays, p.period === "daily" ? 0 : aOwed(p.user_id)) };
  });
  const requests = (await query<{ id: string; plan_id: string; user_id: string; note: string; proposed_items: Array<Record<string, unknown>>; created_at: string; name: string }>(`SELECT r.id, r.plan_id, p.user_id, r.note, r.proposed_items, r.created_at, u.name
    FROM plan_edit_requests r JOIN users u ON u.id=r.requested_by JOIN plans p ON p.id=r.plan_id WHERE r.status='pending' ORDER BY r.created_at`)).rows
    .map(r => ({ id: r.id, plan_id: r.plan_id, rep_id: r.user_id, name: r.name, note: r.note, created_at: r.created_at, what: requestWhat(r.proposed_items || []) }));
  const tot = board.reduce((a, b) => ({ planned: a.planned + b.planned, done: a.done + b.done, tp: a.tp + (b.today?.planned || 0), td: a.td + (b.today?.done || 0) }), { planned: 0, done: 0, tp: 0, td: 0 });
  return { start, end, today, board, plansPending, requests,
    kpi: { reps: board.length, approved: board.filter(b => b.status === "approved").length, pending: plansPending.length + requests.length, planned: tot.planned, done: tot.done, todayPlanned: tot.tp, todayDone: tot.td } };
}
export type TeamWeek = Awaited<ReturnType<typeof teamWeek>>;
