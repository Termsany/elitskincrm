/**
 * The one definition of an open doctor follow-up, as plain SQL (no db import, so client code that imports
 * admin-action-center can use it too). Every follow-up count and list builds on it, so they all agree.
 *
 * Open follow-up =
 *  - a visit's follow-up date (visits.follow_up_at) that the rep has not closed (follow_up_done_at, migration 075),
 *    on a visit that is not cancelled, with no later completed/follow_up visit by the same rep to the same doctor; or
 *  - a follow-up task (doctor_followups) that is still open.
 * Only active reps and active doctors count.
 *
 * Rows: id, source ('visit'|'task'), doctor_id, rep_id, due (date), note, created_at, doctor, clinic, rep_name.
 * `rep` is an SQL expression (e.g. "$1") that limits the rows to one rep.
 */
export function openFollowupsSql(opts: { rep?: string } = {}): string {
  const vRep = opts.rep ? `AND v.sales_rep_id=${opts.rep}` : "";
  const fRep = opts.rep ? `AND f.sales_rep_id=${opts.rep}` : "";
  return `SELECT x.id, x.source, x.doctor_id, x.rep_id, x.due, x.note, x.created_at,
      fd.name AS doctor, COALESCE(fd.clinic_name,'') AS clinic, fu.name AS rep_name
    FROM (
      SELECT v.id::text AS id, 'visit'::text AS source, v.doctor_id, v.sales_rep_id AS rep_id, v.follow_up_at::date AS due,
        COALESCE(v.follow_up_note,'') AS note, v.visited_at AS created_at
      FROM visits v
      WHERE v.follow_up_at IS NOT NULL AND v.follow_up_done_at IS NULL AND v.status::text<>'cancelled' ${vRep}
        AND NOT EXISTS (SELECT 1 FROM visits v2 WHERE v2.doctor_id=v.doctor_id AND v2.sales_rep_id=v.sales_rep_id
          AND v2.visited_at>v.visited_at AND v2.status::text IN ('completed','follow_up'))
      UNION ALL
      SELECT f.id::text, 'task'::text, f.doctor_id, f.sales_rep_id, f.due_at::date,
        concat_ws(' — ', NULLIF(f.title,''), NULLIF(f.note,'')), f.created_at
      FROM doctor_followups f
      WHERE f.completed_at IS NULL AND COALESCE(f.status,'open') NOT IN ('done','completed','closed','cancelled') ${fRep}
    ) x
    JOIN doctors fd ON fd.id=x.doctor_id AND COALESCE(fd.status,'active')='active'
    JOIN users fu ON fu.id=x.rep_id AND fu.active`;
}

/** Overdue follow-ups: open and due before `today` (an SQL date expression, e.g. "$1::date"). */
export function overdueFollowupsSql(today: string, opts: { rep?: string } = {}): string {
  return `SELECT * FROM (${openFollowupsSql(opts)}) ofu WHERE ofu.due < ${today}`;
}
