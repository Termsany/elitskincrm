/** Pure: what «Status» shows and the words it uses (no db import: the screen uses it too). */
export type Money = { target: number; due: number; sales: number };
export type Both = { m: Money; y: Money };
export type StatusRep = Both & { id: string; name: string; products: string[] };
export type StatusProduct = Both & { id: string; name: string; rep: string };
/** plan: a planned visit made on its day · other: made, planned for another day · outside: not in the plan · made: planned this day, visited another ·
 *  open: still to be made · missed / unable: the day passed · stopped: recorded as postponed or cancelled */
export type VState = "plan" | "other" | "outside" | "made" | "open" | "missed" | "unable" | "stopped";
export type StatusVisit = {
  key: string; id: string | null; rep: string; doctorId: string; doctor: string; clinic: string; city: string; at: string; state: VState; stateText: string;
  note: string; outcome: string; nextDay: string; nextNote: string; followed: boolean; ask: string; madeDay: string;
};
export type DayCount = { planned: number; done: number; outside: number; last: string };
export type StatusDay = { d: string; reps: Record<string, DayCount>; visits: StatusVisit[] };
export type StatusData = {
  today: string; daftraAt: string | null; workday: { no: number; all: number; left: number; monthsLeft: number };
  total: Both; reps: StatusRep[]; products: StatusProduct[]; pulse: number[]; days: StatusDay[];
};

export const fmtMoney = (v: number) => {
  const a = Math.abs(v), s = v < -.5 ? "\u200e−" : "";
  return a >= 999_500 ? `${s}${(a / 1e6).toFixed(2).replace(/\.?0+$/, "")} مليون` : a >= 1000 ? `${s}${+(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)} ألف` : `${s}${Math.round(a)}`;
};
export const share = (x: Money) => x.target > 0 ? x.sales / x.target : 0;
/** On pace: nothing due yet, or within 3% of what was due by today. */
export const onPace = (x: Money) => x.due <= 0 || x.sales >= x.due * .97;
export const leftText = (x: Money) => x.target > 0 && x.sales >= x.target ? "اكتمل" : x.target > 0 ? fmtMoney(x.target - x.sales) : "بلا هدف";
const at = (d: string) => new Date(`${d}T12:00:00Z`);
export const dayName = (d: string, o: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) =>
  at(d).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { ...o, timeZone: "UTC" });
export const TAG: Record<VState, "d" | "x" | "o" | ""> = { plan: "d", other: "d", made: "d", outside: "o", missed: "x", unable: "x", open: "", stopped: "" };
/** «زيارة», «زيارتان», «3 زيارات», «12 زيارة» after a number written by the caller. */
export const visitsWord = (n: number) => n === 1 ? "زيارة واحدة" : n === 2 ? "زيارتان" : n >= 3 && n <= 10 ? `${n} زيارات` : `${n} زيارة`;
export function daySummary(c: DayCount, past: boolean) {
  const left = c.planned - c.done, plan = c.planned ? `${c.done} من ${c.planned} من الخطة` : "لا زيارات في خطة هذا اليوم";
  return `${plan}${c.outside ? `، و${c.outside} خارجها` : ""}${left ? `، و${left} ${past ? "فائتة" : "لم تتم بعد"}` : ""}`;
}
