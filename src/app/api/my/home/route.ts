import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/riyadh-day";
import { rankedDoctors } from "@/lib/doctor-suggest";
import { nextWeekStart, weekDays } from "@/lib/plan-week-core";
import { countedPlan, isDone, visitDay } from "@/lib/rep-metrics";
import { dueFollowupDoctorsSql } from "@/lib/followups-sql";
import { outlookMissing } from "@/lib/month-prep";
import { HR_KINDS } from "@/lib/admin-pending";

const none = { rows: [] };

/**
 * Everything the rep home needs in one call: today's plan (every counted plan, with today's done visit), a brief for the next
 * doctor, next week's plan, and the counts behind «مطلوب منك» (lib/rep-home).
 */
export async function GET() {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role !== "sales_rep") return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const today = riyadhToday(), ws = nextWeekStart(today), we = weekDays(ws)[4];
  const [plan, fu, ranked, tasks, next, custody, request, coaching] = await Promise.all([
    query<{ id: string; doctor_id: string; doctor_name: string; clinic_name: string | null; city: string | null; classification: string | null; note: string | null; visit_id: string | null; done_at: string | null }>(`
      SELECT pi.id, pi.doctor_id, d.name doctor_name, d.clinic_name, d.city, upper(d.classification) classification, NULLIF(btrim(pi.note),'') note, t.visit_id, t.done_at
      FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN doctors d ON d.id=pi.doctor_id
      LEFT JOIN LATERAL (SELECT v.id::text visit_id, to_char(v.visited_at AT TIME ZONE 'Asia/Riyadh', 'HH24:MI') done_at FROM visits v
        WHERE v.sales_rep_id=$1 AND v.doctor_id=pi.doctor_id AND ${isDone()} AND ${visitDay()}=$2::date ORDER BY v.visited_at LIMIT 1) t ON true
      WHERE p.user_id=$1 AND ${countedPlan()} AND pi.planned_date=$2::date ORDER BY COALESCE(d.city,''), pi.sort_order NULLS LAST, d.name`, [u.id, today]),
    query<{ n: number }>(dueFollowupDoctorsSql("$1", "$2::date"), [u.id, today]).catch(() => ({ rows: [{ n: 0 }] })),
    rankedDoctors(u.id, today).catch(() => []),
    query<{ late: number; today: number; first: string | null }>(`SELECT count(*) FILTER (WHERE t.due_date < $2::date)::int late, count(*) FILTER (WHERE t.due_date = $2::date)::int today,
        (array_agg(t.title ORDER BY t.due_date, t.created_at))[1] first
      FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id
      WHERE ta.user_id=$1 AND t.archived=false AND ta.status::text IN ('pending','in_progress') AND t.due_date <= $2::date`, [u.id, today]).catch(() => ({ rows: [{ late: 0, today: 0, first: null }] })),
    query<{ id: string; status: string }>(`SELECT p.id, p.status::text status FROM plans p
      WHERE p.user_id=$1 AND p.status::text<>'rejected' AND p.period_start<=$3::date AND p.period_end>=$2::date ORDER BY p.created_at DESC LIMIT 1`, [u.id, ws, we]),
    query<{ n: number }>(`SELECT ((SELECT count(*) FROM custody_moves WHERE rep_id=$1 AND direction='issue' AND acknowledged_at IS NULL)
      + (SELECT count(*) FROM custody_assets WHERE rep_id=$1 AND returned_on IS NULL AND acknowledged_at IS NULL))::int n`, [u.id]).catch(() => ({ rows: [{ n: 0 }] })),
    query<{ id: string; kind: string }>(`SELECT id::text id, kind FROM service_requests WHERE requester_id=$1 AND status='needs_info' ORDER BY updated_at DESC LIMIT 1`, [u.id]).catch(() => none),
    query<{ id: string }>(`SELECT id::text id FROM coaching_rides WHERE rep_id=$1 AND status='shared' AND acknowledged_at IS NULL ORDER BY shared_at DESC LIMIT 1`, [u.id]).catch(() => none),
  ]);
  // brief for the next planned doctor: how long since the last visit, what was noted, and why he matters now
  const nextItem = plan.rows.find(p => !p.visit_id);
  const lastV = nextItem ? (await query<{ days: number; note: string | null }>(`SELECT ($3::date - (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date)::int days, NULLIF(left(btrim(regexp_replace(COALESCE(v.notes,''), '\\s+', ' ', 'g')), 110),'') note
      FROM visits v WHERE v.sales_rep_id=$1 AND v.doctor_id=$2 AND ${isDone()} ORDER BY v.visited_at DESC LIMIT 1`, [u.id, nextItem.doctor_id, today]).catch(() => none)).rows[0] : undefined;
  const nextBrief = nextItem ? { doctor_id: nextItem.doctor_id, days: lastV?.days ?? null, note: lastV?.note ?? null, why: ranked.find(s => s.id === nextItem.doctor_id)?.prio.reason || null } : null;
  // «آخر ما عرضته»: the products he presented in the last 7 days, latest first
  const shown = await query<{ id: string; name: string; seconds: number }>(`SELECT pr.id::text id, pr.name, sum(v.seconds)::int seconds
      FROM detailing_views v JOIN detailing_sessions s ON s.id=v.session_id JOIN products pr ON pr.id=v.product_id
      WHERE s.rep_id=$1 AND s.started_at > now() - interval '7 days' AND pr.active
      GROUP BY pr.id, pr.name ORDER BY max(s.started_at) DESC LIMIT 3`, [u.id]).catch(() => none);
  // end of day: what was done today and what comes next (shown once today's plan is finished)
  const [dayQ, nextQ] = await Promise.all([
    query<{ visits: number; followups: number; interested: number }>(`SELECT count(*)::int visits, count(*) FILTER (WHERE v.follow_up_at IS NOT NULL)::int followups,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM visit_presented_products x WHERE x.visit_id=v.id AND x.reaction::text='interested'))::int interested
      FROM visits v WHERE v.sales_rep_id=$1 AND ${isDone()} AND ${visitDay()}=$2::date`, [u.id, today]).catch(() => ({ rows: [{ visits: 0, followups: 0, interested: 0 }] })),
    query<{ day: string; n: number; first: string | null }>(`SELECT pi.planned_date::text AS day, count(*)::int n, min(d.name) AS first FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN doctors d ON d.id=pi.doctor_id
      WHERE p.user_id=$1 AND ${countedPlan()} AND pi.planned_date > $2::date GROUP BY 1 ORDER BY 1 LIMIT 1`, [u.id, today]).catch(() => none),
  ]);
  const req = request.rows[0];
  return NextResponse.json({
    today, name: (u.name || "").split(" ")[0],
    plan: plan.rows.map(p => ({ ...p, done: !!p.visit_id })),
    nextBrief,
    recentShown: shown.rows,
    day: dayQ.rows[0] || { visits: 0, followups: 0, interested: 0 }, nextDay: nextQ.rows[0] || null,
    nextWeek: next.rows[0] || null,
    act: {
      outlook: await outlookMissing(u.id, today).catch(() => null),
      tasks: tasks.rows[0] || { late: 0, today: 0, first: null },
      followups: fu.rows[0]?.n || 0,
      custody: custody.rows[0]?.n || 0,
      request: req ? { id: req.id, hr: (HR_KINDS as readonly string[]).includes(req.kind) } : null,
      coaching: coaching.rows[0]?.id || null,
      // same set as the «A متأخرون» filter on /doctors: overdue class A (lib/my-alerts gapSql), not paused, not in an upcoming plan
      lateA: ranked.filter(s => s.prio.tags.includes("a_late")).length,
    },
  });
}
