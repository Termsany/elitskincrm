import { query } from "@/lib/db";
import { addDays } from "@/lib/fmt";
import { isDone, visitDay } from "@/lib/rep-metrics";
import { pausedByTeamSql } from "@/lib/doctor-pauses";
import { notify } from "@/lib/notifications/notify";
import { dueItems, markAlerted } from "@/lib/owner-alerts";
import { OUTCOME_AR, type OutcomeId } from "@/lib/visit-outcome";
import { DEFAULT_EVERY, focusState, lateMessage, type FocusDoctor, type FocusVisit } from "@/lib/focus-core";

const HISTORY_DAYS = 90;
const ASK: OutcomeId[] = ["quote", "samples"];

/**
 * The list with each doctor's visits of the last 90 days, late first. `repId`: the reader is a rep, who sees who visited and
 * when, but the notes, results and requests of his own visits only.
 */
export async function focusList(today: string, repId: string | null = null): Promise<FocusDoctor[]> {
  const docs = (await query<{ id: string; name: string; clinic: string; city: string; cls: string; every: number; added: string; last: string | null; last_rep: string | null }>(`
    SELECT d.id::text id, d.name, COALESCE(d.clinic_name,'') clinic, COALESCE(d.city,'') city, COALESCE(d.classification,'') cls,
      f.every_days every, (f.added_at AT TIME ZONE 'Asia/Riyadh')::date::text added, l.day::text last, l.rep last_rep
    FROM focus_doctors f JOIN doctors d ON d.id=f.doctor_id
    LEFT JOIN LATERAL (SELECT ${visitDay()} AS day, u.name rep FROM visits v JOIN users u ON u.id=v.sales_rep_id
      WHERE v.doctor_id=d.id AND ${isDone()} AND ${visitDay()} <= $1::date ORDER BY v.visited_at DESC LIMIT 1) l ON true
    WHERE COALESCE(d.status,'active')='active' AND d.merged_into IS NULL`, [today])).rows;
  if (!docs.length) return [];
  const visits = (await query<{ id: string; doctor_id: string; day: string; rep_id: string; rep: string; notes: string; outcome: OutcomeId | null; next_day: string | null; next_note: string | null; orders: string | null }>(`
    SELECT v.id::text id, v.doctor_id::text doctor_id, ${visitDay()}::text AS day, v.sales_rep_id::text rep_id, u.name rep, COALESCE(v.notes,'') notes, v.outcome,
      v.follow_up_at::text next_day, v.follow_up_note next_note,
      (SELECT string_agg(p.name || ' ×' || vi.quantity, '، ' ORDER BY p.name) FROM visit_items vi JOIN products p ON p.id=vi.product_id WHERE vi.visit_id=v.id AND vi.kind='order') orders
    FROM visits v JOIN users u ON u.id=v.sales_rep_id
    WHERE v.doctor_id = ANY($1::uuid[]) AND ${isDone()} AND ${visitDay()} > $2::date AND ${visitDay()} <= $3::date
    ORDER BY v.visited_at DESC`, [docs.map(d => d.id), addDays(today, -HISTORY_DAYS), today])).rows;
  const byDoctor = new Map<string, FocusVisit[]>();
  for (const v of visits) {
    const own = !repId || v.rep_id === repId, o = own ? v.outcome : null;
    const ask = own ? [o && ASK.includes(o) ? OUTCOME_AR[o] : "", v.orders ? `أوردر: ${v.orders}` : ""].filter(Boolean).join("، ") : "";
    byDoctor.set(v.doctor_id, [...(byDoctor.get(v.doctor_id) ?? []), { id: v.id, day: v.day, rep: v.rep, note: own ? v.notes.trim() : "",
      outcome: o ? OUTCOME_AR[o] : "", ask, nextDay: own ? v.next_day ?? "" : "", nextNote: own ? v.next_note ?? "" : "" }]);
  }
  const rank = { late: 0, soon: 1, ok: 2 };
  const waited = new Map<string, number>();
  return docs.map(d => {
    const list = byDoctor.get(d.id) ?? [], s = focusState(d.last, d.added, d.every, today);
    waited.set(d.id, s.waited);
    return { id: d.id, name: d.name, clinic: d.clinic, city: d.city, cls: d.cls, every: d.every, added: d.added, last: d.last, lastRep: d.last_rep ?? "",
      days: s.days, state: s.state, asks: list.filter(v => v.ask).map(v => ({ day: v.day, text: v.ask })), visits: list };
  }).sort((a, b) => rank[a.state] - rank[b.state] || waited.get(b.id)! - waited.get(a.id)! || a.name.localeCompare(b.name, "ar"));
}

/** One notice a day to every rep that the list changed, refreshed if it changes again the same day. */
async function tellReps(today: string) {
  const n = (await query<{ n: number }>("SELECT count(*)::int n FROM focus_doctors")).rows[0].n;
  await notify({ kind: "focus_list", to: { group: "reps" }, day: today, refresh: true, url: "/doctors?tab=focus",
    message: n ? `قائمة أطباء التركيز اتحدثت: ${n} في القائمة. راجعها وحط زياراتهم في خطتك.` : "قائمة أطباء التركيز فاضية دلوقتي." });
}

export async function addFocus(doctorIds: string[], every: number = DEFAULT_EVERY, by: string, today: string) {
  const r = await query(`INSERT INTO focus_doctors(doctor_id, every_days, added_by)
    SELECT d.id, $2, $3 FROM doctors d WHERE d.id = ANY($1::uuid[]) AND d.merged_into IS NULL AND COALESCE(d.status,'active')='active'
    ON CONFLICT (doctor_id) DO NOTHING`, [doctorIds, every, by]);
  const added = r.rowCount ?? 0;
  if (added) await tellReps(today);
  return added;
}
export async function setEvery(doctorId: string, every: number) {
  return ((await query("UPDATE focus_doctors SET every_days=$2 WHERE doctor_id=$1", [doctorId, every])).rowCount ?? 0) > 0;
}
export async function removeFocus(doctorId: string, today: string) {
  const gone = ((await query("DELETE FROM focus_doctors WHERE doctor_id=$1", [doctorId])).rowCount ?? 0) > 0;
  if (gone) await tellReps(today);
  return gone;
}

/**
 * The owner's morning digest of late doctors (with the other owner alerts, Sunday to Thursday). A doctor is named again
 * only after a new visit or a week (alert_log); one the whole team paused this month is left out.
 */
export async function runFocusAlert(today: string, force = false) {
  const rows = await focusList(today);
  const paused = new Set((await query<{ id: string }>(`SELECT f.doctor_id::text id FROM focus_doctors f WHERE ${pausedByTeamSql("f.doctor_id", "$1::date")}`, [today])).rows.map(x => x.id));
  const late = rows.filter(d => d.state === "late" && !paused.has(d.id)).map(d => ({ ...d, subject: d.id, reason: "", state: d.last ?? "" }));
  const due = await dueItems("focus_overdue", late, today);
  if (!due.length) return { items: 0, written: 0 };
  const { written } = await notify({ kind: "focus_overdue", to: { group: "admins" }, message: lateMessage(due), url: "/doctors?tab=focus", day: today, refresh: force });
  await markAlerted("focus_overdue", due, today);
  return { items: due.length, written };
}
