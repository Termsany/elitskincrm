import { query } from "@/lib/db";
import { openFollowupsSql } from "@/lib/followups-sql";
export { dueFollowupDoctorsSql, followupClosedSql, openFollowupsSql, overdueFollowupsSql } from "@/lib/followups-sql";

/**
 * A rep's open follow-ups in one list: the follow-up date set on a visit (open until a later done visit
 * to that doctor or until the rep closes it) and the follow-up tasks (doctor_followups).
 */
export type OpenFollowup = { id: string; source: "visit" | "task"; doctor_id: string; doctor: string; clinic: string; city: string; cls: string | null; due: string; note: string; product_id: string | null };

export async function openFollowups(repId: string, doctorId?: string): Promise<OpenFollowup[]> {
  const vals: unknown[] = [repId]; let d = "";
  if (doctorId) { vals.push(doctorId); d = "AND o.doctor_id = $2"; }
  return (await query<OpenFollowup>(`SELECT o.id, o.source, o.doctor_id, o.due::text due, o.note, o.doctor, o.clinic, COALESCE(dd.city,'') city, NULLIF(upper(dd.classification),'') cls,
      CASE WHEN o.source='visit' THEN (SELECT pp.product_id FROM visit_presented_products pp WHERE pp.visit_id=o.id::uuid ORDER BY (pp.reaction='interested') DESC LIMIT 1)::text
        ELSE (SELECT f.product_id FROM doctor_followups f WHERE f.id=o.id::uuid)::text END product_id
    FROM (${openFollowupsSql({ rep: "$1" })}) o JOIN doctors dd ON dd.id=o.doctor_id WHERE true ${d} ORDER BY o.due, o.doctor`, vals)).rows;
}

/** Close (done) or move (snooze to a date) one of the rep's follow-ups. Returns false when it isn't theirs. */
export async function updateFollowup(repId: string, source: "visit" | "task", id: string, action: "done" | "snooze", date?: string) {
  if (source === "visit") {
    const r = action === "done"
      ? await query("UPDATE visits SET follow_up_done_at=now() WHERE id=$1 AND sales_rep_id=$2 AND follow_up_at IS NOT NULL RETURNING id", [id, repId])
      : await query("UPDATE visits SET follow_up_at=$3::date, follow_up_done_at=NULL WHERE id=$1 AND sales_rep_id=$2 RETURNING id", [id, repId, date]);
    return !!r.rowCount;
  }
  const r = action === "done"
    ? await query("UPDATE doctor_followups SET status='completed', completed_at=now() WHERE id=$1 AND sales_rep_id=$2 RETURNING id", [id, repId])
    : await query("UPDATE doctor_followups SET due_at=$3::date WHERE id=$1 AND sales_rep_id=$2 RETURNING id", [id, repId, date]);
  return !!r.rowCount;
}
