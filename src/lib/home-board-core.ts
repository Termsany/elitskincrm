/**
 * The pure half of the merged home (الرئيسية + «متابعة الفريق», owner's request of 31 Dec 2026): how the month reads in one
 * sentence, what each remaining working day has to bring, the «what if» projection, and the next step. No db import: the page
 * uses it. Every figure comes from /api/sales, /api/admin/team-board and /api/admin/dashboard; nothing is measured twice.
 */
import type { Fate } from "@/lib/commitment-core";
import { A_GAP, type Need } from "@/lib/dash-health";

/** «8 آلاف»، «18 ألف»، «1.2 مليون»، «900»: a rounded amount the way it is said, its number and word kept on one line. */
export function amountAr(n: number, decimals = false) {
  const a = Math.abs(n);
  if (a >= 999_500) return `${Number((a / 1e6).toFixed(2))}\u00a0مليون`;
  if (a < 1000 && (decimals || a < 500)) return String(Math.round(a));
  const v = decimals ? Number((a / 1000).toFixed(1)) : Math.round(a / 1000);
  return v === 1 ? "ألف" : v === 2 ? "ألفين" : `${v}\u00a0${Number.isInteger(v) && v >= 3 && v <= 10 ? "آلاف" : "ألف"}`;
}

/** One line of the board: the company, or a rep on his products. `due` is where he should be today, `projected` the month end at this pace. */
export type SalesLine = { sold: number; target: number; due: number; projected: number | null };

/** Riyals ahead (+) or behind (−) today's plan; null with no target. A gap under 1% of the plan reads as «on plan». */
export function gapOf(l: SalesLine): number | null {
  if (l.target <= 0) return null;
  const gap = l.sold - l.due;
  return Math.abs(gap) < Math.max(500, l.due * .01) ? 0 : gap;
}

/** The month at another daily pace: `rate` riyals on each working day left. `base` is the pace of the server's own projection. */
export function paceOf(l: SalesLine, left: number) {
  if (left <= 0 || l.projected === null) return null;
  return { base: Math.max(0, (l.projected - l.sold) / left), need: Math.max(0, (l.target - l.sold) / left) };
}
export const endAt = (l: SalesLine, rate: number, left: number) => l.sold + rate * left;

/** The page's title. `who` is «المبيعات» or a rep's name; `verb` its [behind, ahead] words. */
export function headline(who: string, l: SalesLine, verb: readonly [string, string]) {
  const gap = gapOf(l);
  if (gap === null) return `${who}: ${amountAr(l.sold)} ريال هذا الشهر، ولا هدف مسجل`;
  if (gap === 0) return `${who} على خطة اليوم`;
  return gap < 0 ? `${who} ${verb[0]} ${amountAr(gap)} ريال عن خطة اليوم` : `${who} ${verb[1]} خطة اليوم بـ\u00a0${amountAr(gap)} ريال`;
}

/** The sentence under it: who is furthest behind, then what is left for the target. */
export function advice(l: SalesLine, left: number, reps: Array<{ name: string; line: SalesLine }>) {
  const out: string[] = [], worst = reps.map(r => ({ name: r.name, gap: gapOf(r.line) ?? 0 })).sort((a, b) => a.gap - b.gap)[0];
  if (worst && worst.gap < 0) out.push(`أكبر تأخير عند ${worst.name}: ${amountAr(worst.gap)}.`);
  const p = paceOf(l, left);
  if (l.target > 0 && l.sold >= l.target) out.push("هدف الشهر تحقق.");
  else if (l.target > 0 && p) out.push(p.need > p.base ? `الوصول للهدف يحتاج ${amountAr(p.need, true)} كل يوم عمل، والمتوسط الآن ${amountAr(p.base, true)}.` : "بالمتوسط الحالي يصل للهدف آخر الشهر.");
  else if (l.target > 0 && left <= 0) out.push(`انتهت أيام العمل، والباقي على الهدف ${amountAr(l.target - l.sold)}.`);
  return out.join(" ");
}

/** What a projected month end means against the target. */
export function endNote(end: number, target: number) {
  const d = Math.round(end - target);
  if (target <= 0) return "بلا هدف";
  return Math.abs(d) < 500 ? "يصل للهدف" : d > 0 ? `فوق الهدف بـ ${amountAr(d)}` : `أقل من الهدف بـ ${amountAr(d)}`;
}

/** The scale of the bars: a line is drawn up to this share of its target, so a month above target still shows. */
export const BAR_MAX = 1.12;
export const barPos = (value: number, target: number) => target > 0 ? Math.max(0, Math.min(100, value / target / BAR_MAX * 100)) : 0;

export type PlanDay = { day: string; fates: Fate[] };
/** The two latest days of the week's plans up to today, over all reps, so every line shows the same columns. */
export function lastPlanDays(reps: Array<{ days: PlanDay[] }>, today: string) {
  return [...new Set(reps.flatMap(r => r.days.map(d => d.day)))].filter(d => d <= today).sort().slice(-2);
}

/* ───────────── the next step ───────────── */

/** `rep` opens that rep on the page, `kind` lists those doctors; the rest behave as on lib/dash-health. */
export type Step = Omit<Need, "run"> & { run?: Need["run"] | "rep" | "kind"; arg?: string };
/**
 * What the manager does next, one order for the whole page: a rep who needs him, plans to approve, visits to review,
 * customers who stopped buying, distributor invoices with no customer (their sales count for no clinic), then the remaining
 * needs in their own order. Snoozed ones are left out.
 */
export function homeSteps(i: { needs: Need[]; act: Array<{ rep_id: string; name: string; why: string }>; stopped: number; lateA: number; unnamed: number }, snoozed: readonly string[] = []): Step[] {
  const first = i.needs.filter(n => n.id === "approve" || n.id === "red"), rest = i.needs.filter(n => n.id !== "approve" && n.id !== "red");
  const n = i.stopped;
  return [
    ...i.act.map((r): Step => ({ id: `rep-${r.rep_id.slice(0, 13)}`, icon: "reps", tone: "red", title: `${r.name}: يحتاج تدخل`, sub: r.why, cta: "افتح يومه", run: "rep", arg: r.rep_id, snooze: true })),
    ...first,
    ...(n > 0 ? [{ id: "stopped", icon: "sales", tone: "amber" as const, title: n === 1 ? "عميل توقف عن الشراء" : n === 2 ? "عميلان توقفا عن الشراء" : `${n} ${n <= 10 ? "عملاء" : "عميلًا"} توقفوا عن الشراء`, sub: "كانوا يطلبون بانتظام. زيارة تعرف السبب", cta: "اعرضهم", run: "kind" as const, arg: "stopped", snooze: true }] : []),
    ...(i.unnamed > 0 ? [{ id: "unnamed", icon: "receipt", tone: "amber" as const, title: i.unnamed === 1 ? "فاتورة موزّع بلا عميل" : i.unnamed === 2 ? "فاتورتا موزّع بلا عميل" : `${i.unnamed} ${i.unnamed <= 10 ? "فواتير" : "فاتورة"} موزّع بلا عميل`, sub: "مبيعاتها لا تُحسب لأي عيادة حتى تختار العميل", cta: "حدّد العميل", href: "/admin/team#dist-h", snooze: true }] : []),
    // class A doctors late and in no coming plan are listed on this page, so the step counts that list and opens it
    ...rest.map((x): Step => x.id === A_GAP && i.lateA > 0 ? { ...x, title: i.lateA === 1 ? "طبيب فئة A\u200F لم يُزر" : i.lateA === 2 ? "طبيبان فئة A\u200F لم يُزارا" : `${i.lateA} ${i.lateA <= 10 ? "أطباء" : "طبيبًا"} فئة A\u200F لم يُزاروا`, sub: "تأخرت زيارتهم وليسوا في خطة قادمة", href: undefined, run: "kind", arg: "a", snooze: true } : x),
  ].filter(s => !snoozed.includes(s.id));
}
