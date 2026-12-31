import { query } from "@/lib/db";
import { pausedSql } from "@/lib/doctor-pauses";
import { freqJoin } from "@/lib/my-alerts";
import { isDone, visitDay } from "@/lib/rep-metrics";
import { visitClinicSql } from "@/lib/visit-clinic";
import { SKIP_DAYS, type ClinicDoctor } from "@/lib/clinic-doctors-core";

/** The day the feature reached this database: before it nobody could give a reason, so nothing earlier is asked or counted. */
export async function clinicDoctorsStart(): Promise<string> {
  const r = await query<{ d: string }>(`SELECT COALESCE((SELECT (applied_at AT TIME ZONE 'Asia/Riyadh')::date FROM schema_migrations WHERE name='125_clinic_doctor_skips.sql'),
    (now() AT TIME ZONE 'Asia/Riyadh')::date)::text d`);
  return r.rows[0].d;
}

/**
 * For every clinic a rep made a done visit in, on days [from, to]: its doctors and whether each was seen.
 * Expected: active doctors of the clinic (main or other), known on that day, not paused by the rep that month, and due a visit:
 * his month was not complete and his class's gap (30 ÷ visits a month) had passed since the rep last saw him. Doctors he did see are always listed.
 */
export async function clinicDoctors(from: string, to: string, repId?: string): Promise<ClinicDoctor[]> {
  return (await query<ClinicDoctor>(`
    WITH seen AS (
      SELECT v.sales_rep_id rep_id, ${visitDay()} AS day, ${visitClinicSql()} clinic_id, v.doctor_id
      FROM visits v JOIN doctors d ON d.id=v.doctor_id
      WHERE ${isDone()} AND ${visitDay()} BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR v.sales_rep_id=$3)
    ), places AS (SELECT DISTINCT rep_id, day, clinic_id FROM seen WHERE clinic_id IS NOT NULL),
    pairs AS (
      SELECT p.rep_id, p.day, p.clinic_id, l.doctor_id FROM places p JOIN doctor_clinic_links l ON l.clinic_id=p.clinic_id
      UNION SELECT rep_id, day, clinic_id, doctor_id FROM seen WHERE clinic_id IS NOT NULL
    ), x AS (
      SELECT p.*, d.name doctor_name, d.specialty, upper(btrim(d.classification)) cls, COALESCE(pf.visits_per_month, 1) need, d.status, d.created_at,
        EXISTS (SELECT 1 FROM seen s WHERE s.rep_id=p.rep_id AND s.day=p.day AND s.doctor_id=p.doctor_id) visited,
        (SELECT x.created_at FROM doctor_clinics x WHERE x.doctor_id=p.doctor_id AND x.clinic_id=p.clinic_id AND p.clinic_id IS DISTINCT FROM d.clinic_id) linked_at
      FROM pairs p JOIN doctors d ON d.id=p.doctor_id ${freqJoin()}
    )
    SELECT x.rep_id::text, u.name rep_name, x.day::text AS day, x.clinic_id::text, c.name clinic_name, x.doctor_id::text, x.doctor_name, x.specialty, x.cls,
      CASE WHEN x.visited THEN 'visited' WHEN t.status IS NOT NULL THEN 'tried' WHEN k.reason IS NOT NULL THEN 'explained' WHEN n.back THEN 'tried' ELSE 'open' END state,
      k.reason, COALESCE(k.note,'') note, COALESCE(t.status, CASE WHEN n.back THEN 'seen_after' END) tried_status,
      (x.day - n.last)::int days_since
    FROM x JOIN users u ON u.id=x.rep_id JOIN clinics c ON c.id=x.clinic_id
    LEFT JOIN clinic_doctor_skips k ON k.rep_id=x.rep_id AND k.doctor_id=x.doctor_id AND k.day=x.day
    LEFT JOIN LATERAL (SELECT v.status::text status FROM visits v WHERE v.sales_rep_id=x.rep_id AND v.doctor_id=x.doctor_id AND ${visitDay()}=x.day AND NOT ${isDone()}
      ORDER BY v.created_at DESC LIMIT 1) t ON true
    LEFT JOIN LATERAL (SELECT max(${visitDay()}) FILTER (WHERE ${visitDay()} < x.day) AS last, COALESCE(bool_or(${visitDay()} BETWEEN x.day + 1 AND x.day + ${SKIP_DAYS}), false) back
      FROM visits v WHERE v.sales_rep_id=x.rep_id AND v.doctor_id=x.doctor_id AND ${isDone()}) n ON true
    WHERE x.visited OR (x.status='active'
      AND (x.created_at AT TIME ZONE 'Asia/Riyadh')::date <= x.day AND (x.linked_at IS NULL OR (x.linked_at AT TIME ZONE 'Asia/Riyadh')::date <= x.day)
      AND NOT ${pausedSql("x.rep_id", "x.doctor_id", "x.day")}
      AND (SELECT count(*) FROM visits v WHERE v.sales_rep_id=x.rep_id AND v.doctor_id=x.doctor_id AND ${isDone()}
        AND ${visitDay()} >= date_trunc('month', x.day)::date AND ${visitDay()} < x.day) < x.need
      AND (n.last IS NULL OR x.day - n.last >= floor(30.0 / NULLIF(x.need, 0))))
    ORDER BY x.day DESC, u.name, c.name, x.clinic_id, (CASE x.cls WHEN 'A' THEN 1 WHEN 'B' THEN 2 WHEN 'C' THEN 3 ELSE 4 END), days_since DESC NULLS FIRST, x.doctor_name`,
    [from, to, repId ?? null])).rows;
}
