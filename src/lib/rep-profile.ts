import { query } from "@/lib/db";
import { addDays } from "@/lib/fmt";
import { isDone, visitDay } from "@/lib/rep-metrics";
import { enrichedVisits, summarize, todayBoard } from "@/lib/visit-intel";
import { repMonthShare } from "@/lib/targets";
import { repSamples } from "@/lib/doctor-stages";
import { staleDoctors } from "@/lib/my-alerts";
import { repCoaching } from "@/lib/coaching";
import type { Viewer } from "@/lib/coaching-core";
import { needsVisit, SAMPLE_DAYS } from "@/lib/rep-profile-core";
import { visitClinicNameSql } from "@/lib/visit-clinic";

/** The rep profile's data (pure rules in lib/rep-profile-core). Nothing here is the owner's alone: his expenses come on the rep-board row. */

export type RepVisit = { id: string; day: string; time: string; status: string; done: boolean; doctor_id: string; doctor: string; clinic: string; cls: string | null; notes: string; samples: number };

/** His visits, newest first: the «الزيارات» tab pages through them, «آخر النشاط» shows the first few. */
export async function repVisits(repId: string, limit: number, offset = 0) {
  return (await query<RepVisit>(`
    SELECT v.id::text id, ${visitDay()}::text AS day, to_char(v.visited_at AT TIME ZONE 'Asia/Riyadh','HH24:MI') "time", v.status::text status, ${isDone()} done,
      d.id::text doctor_id, d.name doctor, COALESCE(${visitClinicNameSql()},'') clinic, NULLIF(upper(d.classification),'') cls, COALESCE(v.notes,'') notes,
      (SELECT COALESCE(sum(vi.quantity),0)::int FROM visit_items vi WHERE vi.visit_id=v.id AND vi.kind='sample') samples
    FROM visits v JOIN doctors d ON d.id=v.doctor_id WHERE v.sales_rep_id=$1 ORDER BY v.visited_at DESC LIMIT ${limit} OFFSET $2`, [repId, offset])).rows;
}

/**
 * «الملف»: his day (the home's «المناديب اليوم»), the month target (lib/targets, as /sales), visit quality and flags this month
 * (lib/visit-intel), sample conversion (lib/doctor-stages), the overdue doctors (lib/my-alerts), the latest rides the viewer may
 * see (lib/coaching), the last visits and the cities he worked in over the last 90 days.
 */
export async function repOverview(repId: string, today: string, coach: Viewer) {
  const m1 = `${today.slice(0, 7)}-01`;
  const [board, goal, month, samples, stale, coaching, recent, cities] = await Promise.all([
    todayBoard(repId), repMonthShare(repId, today.slice(0, 7), today).catch(() => null), enrichedVisits({ from: m1, to: today, repId }),
    repSamples(repId, addDays(today, -(SAMPLE_DAYS - 1)), today, today), staleDoctors(repId), repCoaching(repId, coach), repVisits(repId, 6),
    query<{ city: string }>(`SELECT btrim(d.city) city FROM visits v JOIN doctors d ON d.id=v.doctor_id
      WHERE v.sales_rep_id=$1 AND ${isDone()} AND v.visited_at > now() - interval '90 days' AND btrim(COALESCE(d.city,''))<>''
      GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 2`, [repId]),
  ]);
  const day = board.board[0] ?? null;
  const k = summarize(month).kpi;
  return {
    day: day && { state: day.state, startedAt: day.startedAt, lastAt: day.lastAt, sinceMin: day.sinceMin, planned: day.planned, done: day.done, visits: day.visits, openCheckins: day.openCheckins },
    goal,
    quality: { visits: k.visits, avgQuality: k.visits ? k.avgQuality : null, flagged: k.redFlags },
    samples: { rate: samples.rate, decided: samples.converted + samples.lost, converted: samples.converted, units: samples.units },
    needs: needsVisit(stale),
    rides: coaching.rides.slice(0, 3).map(r => ({ id: r.id, date: r.date, coach: r.coach, status: r.status, ack: r.acknowledged_at, overall: r.overall, avg: r.avg })),
    recent, cities: cities.rows.map(c => c.city),
  };
}
export type RepOverview = Awaited<ReturnType<typeof repOverview>>;
