/** «أطباء العيادة»: the reasons and the counting (no db import, so the screens use it too). */
export const SKIP_REASONS = { absent: "غير موجود", busy: "مشغول", later: "سأزوره في موعد آخر", recent: "زرته قريبًا", not_target: "منتجاتي لا تناسبه", other: "سبب آخر" } as const;
export type SkipReason = keyof typeof SKIP_REASONS;
/** How many days back a rep may still give a reason. */
export const SKIP_DAYS = 7;

/**
 * One doctor of a clinic the rep visited that day.
 * - visited: a done visit that day (in any clinic);
 * - tried: he recorded a cancelled or postponed entry, which already says why, or came back and saw him within SKIP_DAYS;
 * - explained: he gave a reason; open: neither.
 */
export type ClinicDoctorState = "visited" | "tried" | "explained" | "open";
export type ClinicDoctor = {
  rep_id: string; rep_name: string; day: string; clinic_id: string; clinic_name: string;
  doctor_id: string; doctor_name: string; specialty: string; cls: string; state: ClinicDoctorState;
  reason: SkipReason | null; note: string; tried_status: string | null; days_since: number | null;
};

/** What the screens show as the reason: the rep's own, or the entry he recorded. */
export const skipText = (r: Pick<ClinicDoctor, "state" | "reason" | "note" | "tried_status">) =>
  r.state === "tried" ? (r.tried_status === "postponed" ? "تأجلت الزيارة" : r.tried_status === "seen_after" ? "زاره بعد ذلك" : "أُلغيت الزيارة")
    : r.reason ? (r.reason === "other" && r.note ? r.note : [SKIP_REASONS[r.reason], r.note].filter(Boolean).join(" — ")) : "";

/** A doctor who works in two clinics visited the same day is one doctor to see, so he counts once. */
export function oncePerDay<T extends Pick<ClinicDoctor, "rep_id" | "day" | "doctor_id">>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter(r => { const k = `${r.rep_id}|${r.day}|${r.doctor_id}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export type RepClinicCoverage = { rep_id: string; rep_name: string; clinics: number; expected: number; visited: number; explained: number; open: number };
/**
 * Per rep: the clinic visits that had more than one doctor to see, and of those doctors how many were seen, explained or left
 * without a reason. A clinic with a single doctor says nothing about coverage, so it is left out.
 */
export function clinicCoverage(rows: ClinicDoctor[]): { reps: RepClinicCoverage[]; missed: ClinicDoctor[] } {
  const size = new Map<string, number>(), key = (r: ClinicDoctor) => `${r.rep_id}|${r.day}|${r.clinic_id}`;
  for (const r of rows) size.set(key(r), (size.get(key(r)) ?? 0) + 1);
  const shared = rows.filter(r => size.get(key(r))! > 1), once = oncePerDay(shared);
  const reps = new Map<string, RepClinicCoverage>();
  for (const r of once) {
    const x = reps.get(r.rep_id) ?? { rep_id: r.rep_id, rep_name: r.rep_name, clinics: 0, expected: 0, visited: 0, explained: 0, open: 0 };
    x.expected++;
    if (r.state === "visited") x.visited++; else if (r.state === "open") x.open++; else x.explained++;
    reps.set(r.rep_id, x);
  }
  for (const k of new Set(shared.map(key))) reps.get(k.split("|")[0])!.clinics++;
  return { reps: [...reps.values()].sort((a, b) => b.visited / b.expected - a.visited / a.expected || a.rep_name.localeCompare(b.rep_name)), missed: once.filter(r => r.state !== "visited") };
}
