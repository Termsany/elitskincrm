import { A_UNVISITED_DAYS } from "@/lib/owner-alerts-core";

/**
 * The rep profile («ملف المندوب»), the pure half: who opens it and which of his overdue doctors it lists first.
 * The data is in lib/rep-profile; the page is app/admin/reps/[id].
 */

/** Only the owner and the sales manager open a rep's profile; the manager never gets the owner's tabs or numbers. */
export type ProfileViewer = "owner" | "manager";
export const profileViewer = (u: { role: string; manager?: boolean } | null): ProfileViewer | null =>
  u?.role === "admin" ? (u.manager ? "manager" : "owner") : null;

/** «أطباء يحتاجون زيارة» shows this many rows; «عرض الكل» opens the rest on the doctors page. */
export const NEEDS_VISIT_MAX = 8;
/** The sample conversion window on the profile: the same default as «العينات» on /sales. */
export const SAMPLE_DAYS = 90;

export type Overdue = { id: string; name: string; classification: string; days_since: number; gap_days: number; next_planned: string | null };

/**
 * His overdue doctors (lib/my-alerts.staleDoctors, the one overdue rule) that are not already in an upcoming plan, as the doctors
 * page «متأخرون» filter counts them: class A at A_UNVISITED_DAYS days or more first, longest wait first; then the others by how far
 * they are past their gap. `a` marks the class-A rows, `total` is how many there are in all.
 */
export function needsVisit<T extends Overdue>(rows: T[], max = NEEDS_VISIT_MAX) {
  const isA = (r: Overdue) => r.classification.trim().toUpperCase() === "A" && r.days_since >= A_UNVISITED_DAYS;
  const open = rows.filter(r => !r.next_planned).map(r => ({ ...r, a: isA(r) }));
  open.sort((x, y) => Number(y.a) - Number(x.a) || (x.a ? y.days_since - x.days_since : (y.days_since - y.gap_days) - (x.days_since - x.gap_days)) || x.name.localeCompare(y.name));
  return { rows: open.slice(0, max), total: open.length };
}
