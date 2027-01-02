/**
 * «أطباء التركيز» (pure: shared by the server and the screen). A doctor is late once more than `every` days have passed since
 * the last done visit by anyone — or, if he was never visited, since he was put on the list.
 */
export const DEFAULT_EVERY = 14;
export const EVERY_OPTIONS = [7, 14, 21, 30];
/** This many days before the date he is due, a doctor shows as «قرب موعده». */
export const SOON_DAYS = 3;

export type FocusState = "late" | "soon" | "ok";
export type FocusVisit = { id: string; day: string; rep: string; note: string; outcome: string; ask: string; nextDay: string; nextNote: string };
export type FocusDoctor = {
  id: string; name: string; clinic: string; city: string; cls: string; every: number; added: string;
  last: string | null; lastRep: string; days: number | null; state: FocusState;
  /** What he asked for in the visits of the last 90 days, newest first. */
  asks: { day: string; text: string }[];
  visits: FocusVisit[];
};

const dayNo = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000);
export function focusState(last: string | null, added: string, every: number, today: string): { days: number | null; state: FocusState; waited: number } {
  const days = last ? dayNo(today) - dayNo(last) : null, waited = days ?? dayNo(today) - dayNo(added);
  return { days, waited, state: waited > every ? "late" : waited > every - SOON_DAYS ? "soon" : "ok" };
}

export const daysWord = (n: number) => n === 1 ? "يوم" : n === 2 ? "يومين" : n <= 10 && n >= 3 ? `${n} أيام` : `${n} يوم`;
export const doctorsWord = (n: number) => n === 1 ? "طبيب واحد" : n === 2 ? "طبيبين" : n <= 10 && n >= 3 ? `${n} أطباء` : `${n} طبيب`;
export const sinceText = (days: number | null) => days === null ? "لم يُزر بعد" : days === 0 ? "زاره اليوم" : `آخر زيارة من ${daysWord(days)}`;

/** The owner's digest: a title line, then one line per late doctor. */
export function lateMessage(late: Pick<FocusDoctor, "name" | "clinic" | "days" | "every" | "lastRep">[]) {
  const head = `قائمة التركيز: ${doctorsWord(late.length)} بلا زيارة في موعدها`;
  const lines = late.slice(0, 5).map(d => `${d.name}${d.clinic ? ` (${d.clinic})` : ""}: ${d.days === null ? "لم يُزر منذ إضافته" : `${sinceText(d.days)}${d.lastRep ? ` (${d.lastRep})` : ""}`}، والمطلوب كل ${daysWord(d.every)}`);
  if (late.length > 5) lines.push(`و${doctorsWord(late.length - 5)} غيرهم`);
  return [head, ...lines].join("\n");
}
