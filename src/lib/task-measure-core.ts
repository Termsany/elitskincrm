/** Tasks measured from the visits: the wording and the rules shared by the server and the screens. */
export const METRICS = {
  visits: { label: "زيارات مكتملة", hint: "كل زيارة مكتملة تُحسب" },
  doctors: { label: "أطباء مختلفون", hint: "كل طبيب يُحسب مرة واحدة مهما تكررت زيارته" },
  new_doctors: { label: "أطباء يزورهم لأول مرة", hint: "أطباء لم يزرهم المندوب قبل بداية المدة" },
  product: { label: "زيارات عُرض فيها منتج", hint: "كل زيارة مكتملة سُجّل فيها عرض المنتج المحدد" },
} as const;
export type Metric = keyof typeof METRICS;
export const isMetric = (v: unknown): v is Metric => typeof v === "string" && Object.hasOwn(METRICS, v);
export const METRIC_CLASSES = ["A", "B", "C"] as const;
export const MAX_TARGET = 1000;
/** How long after the due date a visit sent late (recorded offline) still changes the result. */
export const LATE_DAYS = 7;

export type Goal = { metric: Metric; target: number; cls?: string | null; product?: string | null; doctor?: string | null };
/** «أطباء مختلفون من الفئة A» — what is counted, without the number. */
export function goalText(g: Goal): string {
  return [METRICS[g.metric].label, g.metric === "product" && g.product ? `(${g.product})` : "", g.cls ? `من الفئة ${g.cls}` : "", g.doctor ? `للطبيب ${g.doctor}` : ""].filter(Boolean).join(" ");
}
/** The title of a measured task the owner left without one. */
export const goalTitle = (g: Goal) => `${goalText(g)} — الهدف ${g.target}`.slice(0, 200);

/** Sunday–Thursday days in [from, to]. */
export function workDaysBetween(from: string, to: string): number {
  let n = 0;
  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t <= end; t += 86_400_000) if (![5, 6].includes(new Date(t).getUTCDay())) n++;
  return n;
}
export const daysUntil = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const before = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export type Pace = "achieved" | "missed" | "behind" | "on_track" | "not_started";
/** Behind: fewer than the share of the goal that the finished work days of the period call for (today is not held against the rep). */
export function pace(g: { target: number; from: string; due: string }, count: number, today: string): Pace {
  if (count >= g.target) return "achieved";
  if (today > g.due) return "missed";
  if (today < g.from) return "not_started";
  const all = workDaysBetween(g.from, g.due), gone = workDaysBetween(g.from, before(today));
  return all > 0 && count < Math.floor(g.target * gone / all) ? "behind" : "on_track";
}
export const PACE_LABEL: Record<Pace, string> = { achieved: "تحقق الهدف", missed: "انتهت المدة", behind: "متأخر عن المعدل", on_track: "ضمن المعدل", not_started: "لم تبدأ المدة" };

/** The assignee's stored state: it follows the count alone, so a cancelled visit reopens the task and a late one completes it. */
export function measuredStatus(g: { target: number; due: string }, count: number, today: string): "pending" | "in_progress" | "completed" | "failed" {
  return count >= g.target ? "completed" : today > g.due ? "failed" : count > 0 ? "in_progress" : "pending";
}
export const share = (count: number, target: number) => Math.min(100, Math.floor(count / target * 100));
