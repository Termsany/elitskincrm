/** The Riyadh calendar day of a moment as YYYY-MM-DD (the business day everywhere in the CRM). */
export const riyadhDay = (t: string | number | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(t));
/** Today in Riyadh as YYYY-MM-DD. */
export const riyadhToday = () => riyadhDay(new Date());

const CLOCK = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** The Riyadh wall clock at a moment: date (YYYY-MM-DD), month (YYYY-MM), day of month, hour and minute. */
export function riyadhNow(at: Date = new Date()) {
  const p = Object.fromEntries(CLOCK.formatToParts(at).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, month: `${p.year}-${p.month}`, day: Number(p.day), hour: Number(p.hour), minute: Number(p.minute) };
}
/** This month in Riyadh as YYYY-MM. */
export const riyadhMonth = (at: Date = new Date()) => riyadhNow(at).month;
/** Greeting for the Riyadh hour. */
export const greeting = (hour: number = riyadhNow().hour) => hour < 12 ? "صباح الخير" : hour < 17 ? "مساء النور" : "مساء الخير";
