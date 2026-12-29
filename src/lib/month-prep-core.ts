import { addDays } from "@/lib/fmt";
import { addMonths, isBasis, isWork, type Basis, type Both } from "@/lib/targets-core";
import { weekday, weekStartOf } from "@/lib/plan-week-core";

/**
 * «تجهيز الشهر» (pure half, no db import). A rep is ready for a month once he sent
 *   1. what he expects to sell of each of his products («التوقع»), and
 *   2. the plan of the month's first week.
 * The team is chased from PREP_FROM of the month before until GRACE_DAY of the month itself; after that day the
 * outlook no longer changes, so it can be compared with the real sales.
 */
export const PREP_FROM = 20, GRACE_DAY = 5;
export const NOTE_MAX = 500, VALUE_MAX = 99_999_999;
const dayOf = (d: string) => Number(d.slice(8, 10));
export const isMonth = (m: unknown): m is string => typeof m === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(m);

/** The month being prepared on `today`: this one during its first days, else the next one. */
export const prepMonth = (today: string) => dayOf(today) <= GRACE_DAY ? today.slice(0, 7) : addMonths(today.slice(0, 7), 1);
/** The days the home pages show it and the reminders go out. */
export const prepSeason = (today: string) => dayOf(today) >= PREP_FROM || dayOf(today) <= GRACE_DAY;
/** The rep may write or change his outlook of `month`. */
export const outlookOpen = (month: string, today: string) => month === prepMonth(today) || month === addMonths(today.slice(0, 7), 1);

/** The Sunday of the month's first week: the week of its first work day, or the one after when that leaves under three work days. */
export function firstWeek(month: string): string {
  let d = `${month}-01`;
  while (!isWork(d)) d = addDays(d, 1);
  return weekday(d) > 2 ? addDays(weekStartOf(d), 7) : weekStartOf(d);
}

export type PlanStep = "none" | "draft" | "needs_revision" | "pending" | "approved";
/** Sent = waiting for approval or approved. A draft and a plan sent back are still with the rep. */
export const planSent = (s: PlanStep) => s === "pending" || s === "approved";
export const PLAN_STEP: Record<PlanStep, string> = { none: "لم تُرسل", draft: "مسودة لم تُرسل", needs_revision: "أُعيدت للتعديل", pending: "بانتظار الاعتماد", approved: "معتمدة" };

export type Prep = { products: number; outlook: boolean; plan: PlanStep };
/** What is left for him. A rep with no product of his own owes no outlook. */
export function missing(p: Prep): Array<"outlook" | "plan"> {
  return [...(p.products > 0 && !p.outlook ? ["outlook" as const] : []), ...(planSent(p.plan) ? [] : ["plan" as const])];
}
const MISSING = { outlook: "توقع المبيعات", plan: "خطة الأسبوع الأول" };
export const missingText = (m: Array<"outlook" | "plan">) => m.map(x => MISSING[x]).join(" و");

/** The reminder days: the 25th and the 28th before the month, then its first day. */
export const remindDay = (today: string) => [25, 28, 1].includes(dayOf(today));

export type LineIn = { product_id: string; basis: Basis; value: number };
/** The rep's lines as sent: one for each of his products, a number each (zero is an answer, an empty box is not). */
export function checkLines(input: unknown, own: string[]): LineIn[] | string {
  if (!Array.isArray(input)) return "طلب غير صحيح";
  const out = new Map<string, LineIn>();
  for (const x of input as Array<Record<string, unknown> | null>) {
    const id = String(x?.product_id ?? "");
    if (!own.includes(id) || out.has(id)) return "المنتج غير صحيح";
    if (!isBasis(x?.basis)) return "طلب غير صحيح";
    if (x?.value === "" || x?.value === null || x?.value === undefined) return "أدخل توقعك لكل منتج، واكتب 0 إن لم تتوقع بيعًا";
    const value = Number(x.value);
    if (!Number.isFinite(value) || value < 0 || value > VALUE_MAX) return "أدخل رقمًا صحيحًا";
    out.set(id, { product_id: id, basis: x.basis, value: Math.round(value * 100) / 100 });
  }
  return out.size === own.length ? [...out.values()] : "أدخل توقعك لكل منتج، واكتب 0 إن لم تتوقع بيعًا";
}

/** The outlook as a whole percent of the target, over the products that have both in money; null when none has. */
export function ofTarget(rows: Array<{ outlook: Both | null; target: Both | null }>): number | null {
  const both = rows.filter(r => (r.target?.amount ?? 0) > 0 && r.outlook && r.outlook.amount !== null), t = both.reduce((s, r) => s + r.target!.amount!, 0);
  return t ? Math.round(both.reduce((s, r) => s + r.outlook!.amount!, 0) / t * 100) : null;
}

/** Sum of the money sides; `partial` when one of them has no price, so the sum is short. */
export function sumMoney(rows: Array<Both | null>): { amount: number; partial: boolean } {
  let amount = 0, partial = false;
  for (const r of rows) { if (!r) continue; if (r.amount === null) partial = true; else amount += r.amount; }
  return { amount: Math.round(amount * 100) / 100, partial };
}
