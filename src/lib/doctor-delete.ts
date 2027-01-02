import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { HISTORY } from "@/lib/doctor-import-apply";

/**
 * «مسح الطبيب» on the doctor's file (the owner only). A doctor with any history (a visit, a plan, a task, an expense…) is
 * archived: he leaves every list and picker, his past stays in the reports, and he can be brought back. One with nothing at
 * all is deleted for good. Either way he leaves «أطباء التركيز» and the plans of the days to come.
 */
export class DoctorDeleteError extends Error {}
const KEPT = [...HISTORY, "visit_checkins", "opportunities"];
const keptSql = KEPT.map(t => `EXISTS (SELECT 1 FROM ${t} x WHERE x.doctor_id=$1)`).join(" OR ");
/** Planned from tomorrow on, and no visit linked to it. */
const upcomingSql = `FROM plan_items pi WHERE pi.doctor_id=$1 AND pi.planned_date > $2::date AND NOT EXISTS (SELECT 1 FROM plan_item_visits l WHERE l.plan_item_id=pi.id)`;

export type DeletePreview = { mode: "archive" | "delete"; visits: number; upcoming: number; focus: boolean };
/** What pressing the button will do, read before he confirms. Null: no such doctor, or he is already archived or merged. */
export async function deletePreview(id: string, today: string): Promise<DeletePreview | null> {
  const r = (await query<{ kept: boolean; visits: number; upcoming: number; focus: boolean }>(`SELECT (${keptSql}) kept,
      (SELECT count(*) FROM visits v WHERE v.doctor_id=$1)::int visits, (SELECT count(*) ${upcomingSql})::int upcoming,
      EXISTS (SELECT 1 FROM focus_doctors f WHERE f.doctor_id=$1) focus
    FROM doctors d WHERE d.id=$1 AND d.merged_into IS NULL AND COALESCE(d.status,'active')='active'`, [id, today])).rows[0];
  return r ? { mode: r.kept ? "archive" : "delete", visits: r.visits, upcoming: r.upcoming, focus: r.focus } : null;
}

export function deleteDoctor(id: string, by: string, today: string) {
  return transaction(async (c: PoolClient) => {
    const d = (await c.query("SELECT * FROM doctors WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!d) throw new DoctorDeleteError("الطبيب غير موجود");
    if (d.merged_into || (d.status ?? "active") !== "active") throw new DoctorDeleteError("الطبيب ممسوح أو مدموج بالفعل");
    // the history is read before the days to come are cleared: a doctor who was ever planned is kept
    const kept = (await c.query(`SELECT (${keptSql}) kept`, [id])).rows[0].kept as boolean;
    await c.query("DELETE FROM focus_doctors WHERE doctor_id=$1", [id]);
    const upcoming = (await c.query(`DELETE ${upcomingSql}`, [id, today])).rowCount || 0;
    if (kept) await c.query("UPDATE doctors SET status='inactive' WHERE id=$1", [id]);
    else await c.query("DELETE FROM doctors WHERE id=$1", [id]);
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'doctor',$3,$4)", [by, kept ? "archive" : "delete", id,
      JSON.stringify({ name: d.name, clinic: d.clinic_name, city: d.city, specialty: d.specialty, classification: d.classification, phone: d.phone, email: d.email, upcoming })]);
    return { mode: kept ? "archive" as const : "delete" as const, upcoming };
  });
}
