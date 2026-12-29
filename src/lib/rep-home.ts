import { A_UNVISITED_DAYS, countOf } from "@/lib/owner-alerts-core";
import { STEP_TEXT, type SetupStep } from "@/lib/device-status";

/* The rep home's rules (pure, no db import): the top card, the state of each plan row and «مطلوب منك». */

/** A check-in waiting for its visit: on the server, or still on the phone. */
export type Waiting = { key: string; doctor_id: string; doctor: string; at: string };
type PlanLike = { doctor_id: string; done: boolean };

export type RowState = "done" | "waiting" | "todo";
/** ✓ done (a done visit today) · checked in, waiting to be completed · not yet. */
export const rowState = (p: PlanLike, waiting: ReadonlySet<string>): RowState => p.done ? "done" : waiting.has(p.doctor_id) ? "waiting" : "todo";

export type Hero<P> = { kind: "complete"; w: Waiting } | { kind: "next"; item: P } | { kind: "done" } | { kind: "none" };
/**
 * The top card: an open check-in comes first (the oldest, so the rep finishes in order); else the next plan doctor
 * not yet done nor checked in (plan order); else «done» when there was a plan, «none» when there was not.
 */
export function heroOf<P extends PlanLike>(plan: P[], waiting: Waiting[]): Hero<P> {
  const w = [...waiting].sort((a, b) => a.at.localeCompare(b.at))[0];
  if (w) return { kind: "complete", w };
  const ids = new Set(waiting.map(x => x.doctor_id));
  const item = plan.find(p => rowState(p, ids) === "todo");
  return item ? { kind: "next", item } : { kind: plan.length ? "done" : "none" };
}

export type NeedInput = {
  /** weekday of today, 0 = Sunday */
  weekday: number;
  /** open check-ins, the one on the top card included */
  waiting: Waiting[];
  plan: PlanLike[];
  tasks: { late: number; today: number; first: string | null };
  /** doctors with a follow-up due today or overdue */
  followups: number;
  /** issued cash, products or assets the rep has not confirmed */
  custody: number;
  /** a request sent back to him for information */
  request: { id: string; hr: boolean } | null;
  /** a shared coaching report he has not acknowledged */
  coaching: string | null;
  /** class-A doctors past A_UNVISITED_DAYS, not in an upcoming plan */
  lateA: number;
  nextWeek: { id: string; status: string } | null;
  /** the month (YYYY-MM) being prepared while his sales outlook is missing; no figures here */
  outlook?: string | null;
};
/** A row opens its page (`href`) or runs an action on the home (`action`, with its button text `cta`). */
export type Need = { key: string; label: string; tone: "bad" | "warn" | "mute"; href?: string; action?: "draft-week" | "device"; cta?: string };

const DOC = { one: "طبيب", two: "طبيبان", few: "أطباء", many: "طبيبًا" };
const LATE = { one: "مهمة متأخرة", two: "مهمتان متأخرتان", few: "مهام متأخرة", many: "مهمة متأخرة" };
const TODAY = { one: "مهمة مستحقة اليوم", two: "مهمتان مستحقتان اليوم", few: "مهام مستحقة اليوم", many: "مهمة مستحقة اليوم" };

/** «مطلوب منك»: only what needs his action now, most urgent first; each item opens its page (or drafts next week). */
export function needsOf(x: NeedInput): Need[] {
  const out: Need[] = [];
  const top = heroOf(x.plan, x.waiting), inPlan = new Set(x.plan.map(p => p.doctor_id));
  // check-ins outside today's plan that the top card does not show (plan ones show «أكمل» in the plan list)
  for (const w of x.waiting) if (!inPlan.has(w.doctor_id) && !(top.kind === "complete" && top.w.key === w.key))
    out.push({ key: `w:${w.key}`, label: `أكمل زيارة ${w.doctor}`, tone: "warn", href: `/visits/new?doctorId=${w.doctor_id}` });
  const t = x.tasks, one = t.late + t.today === 1 && t.first;
  if (t.late) out.push({ key: "tasks-late", label: one ? `مهمة متأخرة: ${t.first}` : countOf(t.late, LATE), tone: "bad", href: "/work" });
  if (t.today) out.push({ key: "tasks-today", label: one ? `مهمة اليوم: ${t.first}` : countOf(t.today, TODAY), tone: "warn", href: "/work" });
  if (x.followups) out.push({ key: "followups", label: `${countOf(x.followups, DOC)} ${x.followups === 1 ? "له" : x.followups === 2 ? "لهما" : "لهم"} متابعة مستحقة`, tone: "warn", href: "/visits" });
  if (x.custody) out.push({ key: "custody", label: x.custody === 1 ? "استلام عهدة بانتظار تأكيدك" : `استلامات عهدة بانتظار تأكيدك (${x.custody})`, tone: "warn", href: "/custody" });
  if (x.request) out.push({ key: "request", label: "طلب يحتاج معلومات منك", tone: "warn", href: x.request.hr ? `/work?hr=${x.request.id}#hr` : `/requests?request=${x.request.id}` });
  if (x.lateA) out.push({ key: "late-a", label: `${countOf(x.lateA, DOC)} فئة A دون زيارة منذ ${A_UNVISITED_DAYS} يومًا`, tone: "bad", href: "/doctors?tag=a_late" });
  // next week: a draft to send, or nothing yet from Wednesday on (Sun–Thu week)
  if (x.nextWeek?.status === "draft") out.push({ key: "week", label: "مسودة خطة الأسبوع القادم جاهزة — راجعها وأرسلها", tone: "warn", href: `/plans?planId=${x.nextWeek.id}` });
  else if (!x.nextWeek && x.weekday >= 3 && x.weekday <= 6) out.push({ key: "week", label: "لم تُعدّ خطة الأسبوع القادم", tone: "warn", action: "draft-week", cta: "جهّزها" });
  if (x.outlook) out.push({ key: "outlook", label: `تجهيز ${new Intl.DateTimeFormat("ar-EG", { month: "long", timeZone: "UTC" }).format(new Date(`${x.outlook}-15T12:00:00Z`))}: لم ترسل توقعك`, tone: "warn", href: "/plans?tab=month" });
  if (x.coaching) out.push({ key: "coaching", label: "تقرير مرافقة بانتظار اطّلاعك", tone: "mute", href: `/coaching/${x.coaching}` });
  return out;
}

/** The device row of «مطلوب منك» (lib/device-status.setupStep): first in the list until this phone is set up. */
export const deviceNeed = (step: SetupStep | null): Need | null =>
  step && { key: "device", label: STEP_TEXT[step].label, tone: "warn", action: "device", cta: STEP_TEXT[step].cta };
