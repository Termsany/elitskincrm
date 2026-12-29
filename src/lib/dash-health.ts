import type { Morning } from "./morning-summary";
import { addDays, counted, REPS } from "./fmt";

export type Action = { id: string; icon: string; tone: "red" | "amber" | "blue"; prio: number; title: string; sub: string; cta: string; href?: string; run?: "remind" };
export type ActionIn = {
  manager: boolean;
  reps: number; withPlan: number | null; pendingTotal: number;
  insights: Array<{ id?: string; tone: string; title: string; text: string; href: string }>; morning: Morning | null;
};

const DAY_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
/** «أمس» only when the last working day really was yesterday; otherwise its name (on Saturday/Sunday: «يوم الخميس»). */
export function idleDay(today: string, lastWork: string) {
  return lastWork === addDays(today, -1) ? "أمس" : `يوم ${DAY_AR[new Date(`${lastWork}T12:00:00Z`).getUTCDay()]}`;
}

/** The suggested actions, most important first. Only real data — nothing is invented. */
export function startActions(i: ActionIn): Action[] {
  const out: Action[] = [];
  const red = i.insights.find(x => x.tone === "red");
  if (red) out.push({ id: "red", icon: "flag", tone: "red", prio: 95, title: red.title, sub: red.text, cta: "راجعها", href: red.href });
  if (i.withPlan !== null && i.reps > 0 && i.withPlan < i.reps) { const m = i.reps - i.withPlan; out.push({ id: "plans", icon: "plans", tone: "amber", prio: 90, title: `${counted(m, REPS)} بلا خطة للأسبوع القادم`, sub: "يُعدّ كل مندوب خطته ويرسلها إليك لاعتمادها", cta: "ذكّرهم", run: "remind" }); }
  const m = i.morning;
  if (m?.visits.idle.length) out.push({ id: "idle", icon: "reps", tone: "amber", prio: 60, title: `${counted(m.visits.idle.length, REPS)} بلا زيارات ${idleDay(m.date, m.yesterday)}`, sub: m.visits.idle.join("، "), cta: "المناديب", href: "/visits" });
  if (m && m.followupsToday > 0) out.push({ id: "fu", icon: "time", tone: "blue", prio: 50, title: `${m.followupsToday} متابعة مع أطباء اليوم`, sub: "مواعيد متابعة حُددت في الزيارات", cta: "فتح", href: "/visits?tab=visits" });
  return out.sort((a, b) => b.prio - a.prio);
}

/** One line of «يحتاج قرارك الآن». `run: "plans"` opens the approval sheet; `snooze` marks the ones «لاحقًا» may put off for the day. */
export type Need = Omit<Action, "prio" | "run"> & { run?: "remind" | "plans"; snooze: boolean };
export type NeedIn = ActionIn & { inbox: Array<{ key: string; noun: readonly [string, string]; count: number }> };
export const NEEDS_SHOWN = 3;
/** The insight about class A doctors nobody visited (lib/admin-dashboard gives it this id). */
export const A_GAP = "a-gap";

/**
 * What waits for the owner or the sales manager, in the page's one order: plans to approve, visits to review, reps without
 * next week's plan, the other decisions, class A doctors not visited, then the remaining suggestions. Plans and decisions
 * cannot be put off; the rest leave the list for today when snoozed.
 */
export function homeNeeds(i: NeedIn, snoozed: readonly string[] = []): Need[] {
  const plans = i.inbox.find(x => x.key === "plans")?.count ?? 0, others = i.pendingTotal - plans;
  const actions = startActions(i).filter(a => !snoozed.includes(a.id)).map(({ prio: _p, ...a }): Need => { void _p; return { ...a, snooze: true }; });
  const pick = (id: string) => actions.filter(a => a.id === id);
  const gap = i.insights.find(x => x.id === A_GAP);
  return [
    ...(plans > 0 ? [{ id: "approve", icon: "plans", tone: "amber" as const, title: plans === 1 ? "خطة تنتظر اعتمادك" : plans === 2 ? "خطتان تنتظران اعتمادك" : `${counted(plans, ["خطة", "خطتان", "خطط", "خطة"])} تنتظر اعتمادك`, sub: "اعتمدها هنا، أو أعدها بسبب", cta: "راجع", run: "plans" as const, snooze: false }] : []),
    ...pick("red"),
    ...pick("plans"),
    ...(others > 0 ? [{ id: "decisions", icon: "work", tone: "blue" as const, title: `${counted(others, ["قرار", "قراران", "قرارات", "قرارًا"])} بانتظارك`, sub: i.inbox.filter(x => x.key !== "plans" && x.count > 0).map(x => `${x.count} ${x.count === 1 ? x.noun[0] : x.noun[1]}`).join(" · "), cta: "افتح", href: "/work#decisions", snooze: false }] : []),
    ...(gap ? [{ id: A_GAP, icon: "doctors", tone: "amber" as const, title: gap.title, sub: gap.text, cta: "اعرض", href: gap.href, snooze: false }] : []),
    ...actions.filter(a => a.id !== "red" && a.id !== "plans"),
  ];
}
