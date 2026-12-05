import { DONE_SQL } from "./visit-workflow";

/**
 * SQL boolean: the follow-up date on visit `v` is closed — the rep marked it done (follow_up_done_at, migration 075),
 * or made a later done visit (completed/follow_up) to the same doctor.
 */
export const followupClosedSql = (v = "v") => `(${v}.follow_up_done_at IS NOT NULL OR EXISTS (SELECT 1 FROM visits fc WHERE fc.doctor_id=${v}.doctor_id
    AND fc.sales_rep_id=${v}.sales_rep_id AND fc.visited_at>${v}.visited_at AND fc.status::text IN ${DONE_SQL}))`;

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
      WHERE v.follow_up_at IS NOT NULL AND v.status::text<>'cancelled' ${vRep} AND NOT ${followupClosedSql("v")}
      UNION ALL
      SELECT f.id::text, 'task'::text, f.doctor_id, f.sales_rep_id, f.due_at::date,
        concat_ws(' — ', NULLIF(f.title,''), NULLIF(f.note,'')), f.created_at
      FROM doctor_followups f
      WHERE f.completed_at IS NULL AND COALESCE(f.status,'open') NOT IN ('done','completed','closed','cancelled') ${fRep}
    ) x
    JOIN doctors fd ON fd.id=x.doctor_id AND COALESCE(fd.status,'active')='active'
    JOIN users fu ON fu.id=x.rep_id AND fu.active`;
}

/**
 * Count of doctors with an open follow-up due on or before `today` (an SQL date expression) for rep `rep`:
 * the rep's bell, the rep home and the doctors list «متابعات» tag (which lists doctors) all show this number.
 */
export function dueFollowupDoctorsSql(rep: string, today: string): string {
  return `SELECT count(DISTINCT o.doctor_id)::int n FROM (${openFollowupsSql({ rep })}) o WHERE o.due <= ${today}`;
}

/** Overdue follow-ups: open and due before `today` (an SQL date expression, e.g. "$1::date"). */
export function overdueFollowupsSql(today: string, opts: { rep?: string } = {}): string {
  return `SELECT * FROM (${openFollowupsSql(opts)}) ofu WHERE ofu.due < ${today}`;
}
