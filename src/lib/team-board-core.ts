import type { Fate } from "@/lib/commitment-core";

/**
 * Pure rules of «متابعة الفريق» (no db import: the page uses them too).
 *
 * A rep's state is the worse of two readings (owner's decision, 30 Dec 2026):
 * - commitment: plan items done ÷ items already due this week (commitment-core)
 * - sales: his month's sales ÷ where his target should be today
 * Each reads «منتظم» from OK_PCT, «متابعة» from FOLLOW_PCT, «يحتاج تدخل» below it. A reading with nothing to measure (no item due,
 * no target) is left out. Sales alone never say «يحتاج تدخل» before day SALES_ACT_DAY of the month: one invoice moves the figure.
 */
export const OK_PCT = 80;
export const FOLLOW_PCT = 50;
export const SALES_ACT_DAY = 15;

export type Status = "ok" | "follow" | "act";
export const STATUS_AR: Record<Status, string> = { ok: "منتظم", follow: "متابعة", act: "يحتاج تدخل" };
const RANK: Record<Status, number> = { ok: 0, follow: 1, act: 2 };
const pctOf = (a: number, b: number) => b > 0 ? Math.round(a / b * 100) : null;
const tier = (p: number | null): Status | null => p === null ? null : p >= OK_PCT ? "ok" : p >= FOLLOW_PCT ? "follow" : "act";

export function repStatus(i: { done: number; due: number; sales: number | null; salesDue: number | null; dayOfMonth: number }) {
  const commitPct = pctOf(i.done, i.due), salesPct = i.sales === null || i.salesDue === null ? null : pctOf(i.sales, i.salesDue);
  const commit = tier(commitPct);
  let sales = tier(salesPct);
  if (sales === "act" && i.dayOfMonth < SALES_ACT_DAY) sales = "follow";
  const status: Status = [commit, sales].reduce<Status>((w, s) => s && RANK[s] > RANK[w] ? s : w, "ok");
  /** which reading set the state; null when the rep is «منتظم» or nothing could be measured */
  const because: "commit" | "sales" | "both" | null = status === "ok" ? null : commit === status && sales === status ? "both" : commit === status ? "commit" : "sales";
  return { status, commitPct, salesPct, because, measured: commit !== null || sales !== null,
    /** many visits, weak sales: commitment reads «منتظم» while sales do not */
    busyButWeak: commit === "ok" && sales !== null && sales !== "ok" };
}
export const worstFirst = (a: Status, b: Status) => RANK[b] - RANK[a];

/** The plan's items in the order they are drawn: by day, the done ones of a day first. */
const FATE_ORDER: Record<Fate, number> = { on_day: 0, early: 1, late: 2, unable: 3, missed: 4, open: 5 };
export const tickOrder = (items: Array<{ day: string; fate: Fate }>) => [...items].sort((a, b) => a.day.localeCompare(b.day) || FATE_ORDER[a.fate] - FATE_ORDER[b.fate]).map(i => i.fate);

/** The same marks grouped by plan day: the home draws the last two days of the week. */
export const planDays = (items: Array<{ day: string; fate: Fate }>) => [...new Set(items.map(i => i.day))].sort().map(day => ({ day, fates: tickOrder(items.filter(i => i.day === day)) }));

/** The kinds of «أطباء يحتاجون تحركًا», in the order of the page; `tone` red = late, gold = waiting, teal = an opening. */
export const DOCTOR_KINDS = [
  { key: "a", label: "طبيب A لم يُزر", tone: "red", act: "كلّف بزيارة", task: "زيارة" },
  { key: "out", label: "طبيب مهم خارج الخطة", tone: "red", act: "كلّف بزيارة", task: "إدراج في الخطة وزيارة" },
  { key: "quote", label: "عرض سعر بلا متابعة", tone: "red", act: "اطلب متابعة", task: "متابعة عرض السعر" },
  { key: "sample", label: "عينة بلا نتيجة", tone: "gold", act: "اطلب متابعة", task: "متابعة نتيجة العينة" },
  { key: "stuck", label: "زيارات كثيرة بلا تقدم", tone: "gold", act: "اطلب زيارة مشتركة", task: "زيارة مشتركة" },
  { key: "stopped", label: "عميل توقف عن الشراء", tone: "gold", act: "كلّف بزيارة", task: "زيارة عميل توقف عن الشراء" },
  { key: "ready", label: "جاهز لخطوة بيع", tone: "teal", act: "اطلب متابعة", task: "متابعة فرصة بيع" },
] as const;
export type DoctorKind = typeof DOCTOR_KINDS[number]["key"];
/** Presentations of one product to one doctor that all read «مهتم» with no sample and no purchase: the pair is stuck. */
export const STUCK_VISITS = 4;
/** A class-A doctor in no plan (past or coming) for this many days is «خارج الخطة». */
export const OUT_OF_PLAN_DAYS = 21;
/** A quote request with no follow-up date waits this many days before it is listed. */
export const QUOTE_WAIT_DAYS = 3;
/** A sample with no visit after it waits this many days before it is listed. */
export const SAMPLE_WAIT_DAYS = 14;
export const LIST_LIMIT = 30;

export type ActionDoctor = { id: string; name: string; where: string; why: string; last: string; next: string; rep_id: string | null; rep: string | null; product: string | null };
