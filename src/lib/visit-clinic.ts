/**
 * Where a visit took place. visits.clinic_id is set only when the visit was in one of the doctor's other clinics
 * (doctor_clinics); otherwise the visit belongs to his main clinic (doctors.clinic_id). Every report that counts a visit
 * or a sample for a clinic reads these, never doctors.clinic_id directly.
 * To ask which doctors a clinic has, read the view doctor_clinic_links (main and other clinics).
 */
export const visitClinicSql = (v = "v", d = "d") => `COALESCE(${v}.clinic_id, ${d}.clinic_id)`;
/** The clinic's name as shown beside the visit. */
export const visitClinicNameSql = (v = "v", d = "d") => `COALESCE((SELECT vcl.name FROM clinics vcl WHERE vcl.id=${v}.clinic_id), ${d}.clinic_name)`;
/** The visit's city: the other clinic's own city, else the doctor's. */
export const visitCitySql = (v = "v", d = "d") => `COALESCE((SELECT NULLIF(btrim(vcl.city),'') FROM clinics vcl WHERE vcl.id=${v}.clinic_id), ${d}.city)`;
/** A doctor's clinics as JSON [{id,name,city,main}], main first; null when he has one clinic or none (nothing to choose). */
export const doctorClinicsSql = (d = "d") => `(SELECT json_agg(json_build_object('id', dcc.id, 'name', CASE WHEN dcl.is_main THEN COALESCE(NULLIF(btrim(${d}.clinic_name),''), dcc.name) ELSE dcc.name END,
    'city', COALESCE(dcc.city,''), 'main', dcl.is_main) ORDER BY dcl.is_main DESC, dcc.name)
  FROM doctor_clinic_links dcl JOIN clinics dcc ON dcc.id=dcl.clinic_id WHERE dcl.doctor_id=${d}.id HAVING count(*) > 1)`;
export type DoctorClinic = { id: string; name: string; city: string; main: boolean };

export const NOT_HIS_CLINIC = "هذه العيادة ليست من عيادات الطبيب";
type Q = { query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> };
/**
 * The value to store in visits.clinic_id for the clinic the rep chose: null for the main clinic, undefined when it is not one
 * of the doctor's clinics. A link removed since, or a clinic merged into another, still counts: the visit may have waited on
 * the device.
 */
export async function resolveVisitClinic(c: Q, doctorId: string, clinicId: string | null | undefined): Promise<string | null | undefined> {
  if (!clinicId) return null;
  const r = (await c.query(`SELECT k.id::text id, k.id=d.clinic_id is_main,
      EXISTS (SELECT 1 FROM doctor_clinics x WHERE x.doctor_id=d.id AND x.clinic_id IN ($2::uuid, k.id)) linked
    FROM doctors d, clinics g JOIN clinics k ON k.id=COALESCE(g.merged_into, g.id) WHERE d.id=$1 AND g.id=$2::uuid`, [doctorId, clinicId])).rows[0];
  if (!r) return undefined;
  return r.is_main ? null : r.linked ? String(r.id) : undefined;
}
