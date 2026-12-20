import { riyadhToday } from "@/lib/riyadh-day";

export type FollowUpState = "done" | "missed" | "open";
export const FOLLOW_UP_LABEL: Record<FollowUpState, string> = { done: "تمت", missed: "فائتة", open: "لم تتم بعد" };

/**
 * A visit's follow-up as the owner sees it: done, missed (its day has passed in Riyadh) or still open.
 * The day is the Riyadh business day, never the UTC one: between 00:00 and 03:00 Riyadh the UTC date is still yesterday,
 * so a follow-up due yesterday would read «لم تتم بعد» for three hours — on the first of a month or a year, a whole period late.
 */
export function followUpState(dueDay: string, done: boolean | null | undefined, today: string = riyadhToday()): FollowUpState {
  if (done) return "done";
  return dueDay.slice(0, 10) < today ? "missed" : "open";
}
