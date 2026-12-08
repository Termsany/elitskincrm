/**
 * Quick check-in at the clinic («تسجيل حضور»): the rep taps once on arrival (time + GPS), then completes the visit any time that
 * Riyadh day. The visit saved for that doctor on that day takes its time and location from the check-in, so the location and
 * burst checks (visit-intel) judge the arrival, not the late entry. A check-in alone is not a visit and counts nowhere.
 */
type Q = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> }; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Checkin = { id: string; doctor_id: string; checked_in_at: Date; lat: number | null; lng: number | null; accuracy_m: number | null; visit_id: string | null };

const cols = (k = "") => `${k}id::text id, ${k}doctor_id::text doctor_id, ${k}checked_in_at, ${k}lat, ${k}lng, ${k}accuracy_m, ${k}visit_id::text visit_id`;
const COLS = cols();
const riyadhDate = (col: string) => `(${col} AT TIME ZONE 'Asia/Riyadh')::date`;
/** A check-in made offline may reach the server late (next morning at worst); beyond this it is refused. */
const MAX_DELAY_H = 36;

/** When the rep arrived: the phone's capture time (offline check-ins arrive later), never in the future, at most 36 h old. */
export function checkinTime(captured: string | undefined, now = new Date()): { at: Date; error?: undefined } | { at?: undefined; error: string } {
  if (!captured) return { at: now };
  const t = new Date(captured).getTime();
  if (!Number.isFinite(t)) return { error: "وقت الحضور غير صحيح" };
  if (t > now.getTime() + 5 * 60 * 1000) return { error: "لا يمكن تسجيل حضور بوقت في المستقبل" };
  if (t < now.getTime() - MAX_DELAY_H * 3600 * 1000) return { error: `لا يُقبل حضور مضى عليه أكثر من ${MAX_DELAY_H} ساعة` };
  return { at: new Date(Math.min(t, now.getTime())) };
}

type CheckinInput = { doctorId: string; clientKey: string; at: Date; lat?: number; lng?: number; accuracy_m?: number };

/**
 * Records a check-in once per phone tap (clientKey). A second tap for a doctor who already has an open check-in that day
 * returns the first one. Null when the doctor is not an active doctor.
 */
export async function recordCheckin(c: Q, repId: string, x: CheckinInput): Promise<{ checkin: Checkin; created: boolean } | null> {
  const same = await c.query(`SELECT ${COLS} FROM visit_checkins WHERE rep_id=$1 AND client_key=$2`, [repId, x.clientKey]);
  if (same.rows[0]) return { checkin: same.rows[0], created: false };
  const doctor = await c.query("SELECT 1 FROM doctors WHERE id=$1 AND COALESCE(status,'active')='active' AND merged_into IS NULL", [x.doctorId]);
  if (!doctor.rowCount) return null;
  const open = await c.query(`SELECT ${COLS} FROM visit_checkins WHERE rep_id=$1 AND doctor_id=$2 AND visit_id IS NULL
    AND ${riyadhDate("checked_in_at")} = ${riyadhDate("$3::timestamptz")} ORDER BY checked_in_at LIMIT 1`, [repId, x.doctorId, x.at]);
  if (open.rows[0]) return { checkin: open.rows[0], created: false };
  const ins = await c.query(`INSERT INTO visit_checkins(rep_id, doctor_id, checked_in_at, lat, lng, accuracy_m, client_key) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (rep_id, client_key) DO NOTHING RETURNING ${COLS}`, [repId, x.doctorId, x.at, x.lat ?? null, x.lng ?? null, x.accuracy_m ?? null, x.clientKey]);
  if (ins.rows[0]) return { checkin: ins.rows[0], created: true };
  // the same tap arrived twice at once: the other request inserted it
  return { checkin: (await c.query(`SELECT ${COLS} FROM visit_checkins WHERE rep_id=$1 AND client_key=$2`, [repId, x.clientKey])).rows[0], created: false };
}

/** The rep's check-ins of a Riyadh day still waiting for their visit, oldest first. */
export async function openCheckins(c: Q, repId: string, day: string) {
  return (await c.query(`SELECT ${cols("k.")}, d.name doctor_name, COALESCE(d.clinic_name,'') clinic_name
    FROM visit_checkins k JOIN doctors d ON d.id=k.doctor_id WHERE k.rep_id=$1 AND k.visit_id IS NULL AND ${riyadhDate("k.checked_in_at")} = $2::date ORDER BY k.checked_in_at`, [repId, day])).rows as Array<Checkin & { doctor_name: string; clinic_name: string }>;
}

/** Removes a check-in made by mistake: only the rep's own, and only while no visit uses it. */
export async function deleteCheckin(c: Q, repId: string, id: string) {
  return !!(await c.query("DELETE FROM visit_checkins WHERE id=$1 AND rep_id=$2 AND visit_id IS NULL", [id, repId])).rowCount;
}

/**
 * Inside the visit's transaction: links the latest open check-in of this rep for this doctor on the visit's Riyadh day, and gives
 * the visit the check-in's time and location (the client's values are replaced). Null when there is none.
 */
export async function linkCheckin(c: Q, repId: string, doctorId: string, visitId: string, at: Date) {
  return (await c.query(`WITH k AS (
      UPDATE visit_checkins SET visit_id=$4 WHERE id = (SELECT id FROM visit_checkins WHERE rep_id=$1 AND doctor_id=$2 AND visit_id IS NULL
        AND ${riyadhDate("checked_in_at")} = ${riyadhDate("$3::timestamptz")} ORDER BY checked_in_at DESC LIMIT 1 FOR UPDATE)
      RETURNING id, checked_in_at, lat, lng, accuracy_m)
    UPDATE visits v SET visited_at=k.checked_in_at, lat=k.lat, lng=k.lng, accuracy_m=k.accuracy_m FROM k WHERE v.id=$4 RETURNING k.id::text id, k.checked_in_at`,
  [repId, doctorId, at, visitId])).rows[0] as { id: string; checked_in_at: Date } | undefined ?? null;
}
