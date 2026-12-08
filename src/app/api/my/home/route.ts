import { NextResponse } from "next/server";
import { repMonthShare } from "@/lib/targets";
import { requireUser } from "@/lib/guard";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/riyadh-day";
import { rankedDoctors } from "@/lib/doctor-suggest";
import { nextWeekStart, weekDays } from "@/lib/plan-week-core";
import { officeByDay } from "@/lib/office-time";
import { countedPlan, isDone, visitDay } from "@/lib/rep-metrics";
import { dueFollowupDoctorsSql } from "@/lib/followups-sql";


/** Everything the rep home needs in one call: today's plan (every counted plan, as the week strip), doctors with a follow-up due, late doctors, month target (lib/targets, as on /sales), open tasks, next week's plan. */
export async function GET() {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role !== "sales_rep") return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const today = riyadhToday(), ws = nextWeekStart(today), we = weekDays(ws)[4];
  const [plan, fu, stale, tasks, next, taskList, recent, goal] = await Promise.all([
    query<{ id: string; doctor_id: string; doctor_name: string; clinic_name: string | null; city: string | null; phone: string | null; classification: string | null; note: string | null; done_at: string | null; sort_order: number | null }>(`
      SELECT pi.id, pi.doctor_id, d.name doctor_name, d.clinic_name, d.city, NULLIF(d.phone,'') phone, upper(d.classification) classification, pi.note, pi.sort_order,
        (SELECT to_char(min(v.visited_at) AT TIME ZONE 'Asia/Riyadh', 'HH24:MI') FROM visits v WHERE v.sales_rep_id=$1 AND v.doctor_id=pi.doctor_id AND ${isDone()}
          AND ${visitDay()}=$2::date) done_at
      FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN doctors d ON d.id=pi.doctor_id
      WHERE p.user_id=$1 AND ${countedPlan()} AND pi.planned_date=$2::date ORDER BY COALESCE(d.city,''), pi.sort_order NULLS LAST, d.name`, [u.id, today]),
    query<{ n: number }>(dueFollowupDoctorsSql("$1", "$2::date"), [u.id, today]).catch(() => ({ rows: [{ n: 0 }] })),
    rankedDoctors(u.id, today).catch(() => []),
    query<{ n: number; late: number }>(`SELECT count(*)::int n, count(*) FILTER (WHERE t.due_date < $2::date)::int late FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id
      WHERE ta.user_id=$1 AND t.archived=false AND ta.status::text IN ('pending','in_progress')`, [u.id, today]).catch(() => ({ rows: [{ n: 0, late: 0 }] })),
    query<{ id: string; status: string; visits: number }>(`SELECT p.id, p.status::text status, (SELECT count(*)::int FROM plan_items pi WHERE pi.plan_id=p.id) visits FROM plans p
      WHERE p.user_id=$1 AND p.status::text<>'rejected' AND p.period_start<=$3::date AND p.period_end>=$2::date ORDER BY p.created_at DESC LIMIT 1`, [u.id, ws, we]),
    query<{ id: string; title: string; due: string | null; late: boolean }>(`SELECT t.id::text id, t.title, t.due_date::text due, (t.due_date IS NOT NULL AND t.due_date < $2::date) late FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id
      WHERE ta.user_id=$1 AND t.archived=false AND ta.status::text IN ('pending','in_progress') ORDER BY t.due_date NULLS LAST, t.created_at LIMIT 4`, [u.id, today]).catch(() => ({ rows: [] })),
    query<{ id: string; doctor_id: string; doctor: string; clinic: string; at: string; status: string }>(`SELECT v.id::text id, d.id::text doctor_id, d.name doctor, COALESCE(d.clinic_name,'') clinic, v.visited_at::text at, v.status::text status
      FROM visits v JOIN doctors d ON d.id=v.doctor_id WHERE v.sales_rep_id=$1 AND ${isDone()} ORDER BY v.visited_at DESC LIMIT 4`, [u.id]).catch(() => ({ rows: [] })),
    repMonthShare(u.id, today.slice(0, 7), today).catch(() => null),
  ]);
  // brief for the next planned visit: how long since the last one, what was noted, and why it matters now
  const nextItem = plan.rows.find(p => !p.done_at);
  const lastV = nextItem ? (await query<{ days: number; note: string | null }>(`SELECT ($3::date - (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date)::int days, NULLIF(left(btrim(regexp_replace(COALESCE(v.notes,''), '\\s+', ' ', 'g')), 110),'') note
      FROM visits v WHERE v.sales_rep_id=$1 AND v.doctor_id=$2 AND ${isDone()} ORDER BY v.visited_at DESC LIMIT 1`, [u.id, nextItem.doctor_id, today]).catch(() => ({ rows: [] }))).rows[0] : undefined;
  const nextBrief = nextItem ? { doctor_id: nextItem.doctor_id, days: lastV?.days ?? null, note: lastV?.note ?? null, why: stale.find(s => s.id === nextItem.doctor_id)?.prio.reason || null } : null;
  const office = await officeByDay(u.id, today, today);
  const inPlan = new Set(plan.rows.map(p => p.doctor_id));
  const late = stale.filter(s => !s.paused && s.prio.tags.includes("late") && !s.in_plan_next && !inPlan.has(s.id))
    .map(s => ({ ...s, classification: (s.classification || "").toUpperCase(), overdue_days: (s.days_since ?? 0) - (s.gap_days ?? 0) }));
  return NextResponse.json({
    goal, today, name: (u.name || "").split(" ")[0],
    plan: plan.rows.map(p => ({ ...p, done: !!p.done_at })),
    followups: fu.rows[0]?.n || 0,
    lateA: late.filter(l => l.classification === "A").length,
    late: late.slice(0, 4).map(l => ({ id: l.id, name: l.name, clinic: l.clinic_name, city: l.city, classification: l.classification, overdue_days: l.overdue_days })), lateCount: late.length,
    tasks: { open: tasks.rows[0]?.n || 0, late: tasks.rows[0]?.late || 0 },
    nextWeek: { start: ws, plan: next.rows[0] || null },
    nextBrief, taskList: taskList.rows, recent: recent.rows,
    office: (office[today] || 0),
  });
}
