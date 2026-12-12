import type { Morning } from "./morning-summary";
import { addDays, counted, REPS } from "./fmt";

export type Action = { id: string; icon: string; tone: "red" | "amber" | "blue"; prio: number; title: string; sub: string; cta: string; href?: string; run?: "remind" };
export type ActionIn = {
  manager: boolean;
  reps: number; withPlan: number | null; pendingTotal: number;
  insights: Array<{ tone: string; title: string; text: string; href: string }>; morning: Morning | null;
};

const DAY_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
/** «أمس» only when the last working day really was yesterday; otherwise its name (on Saturday/Sunday: «يوم الخميس»). */
export function idleDay(today: string, lastWork: string) {
  return lastWork === addDays(today, -1) ? "أمس" : `يوم ${DAY_AR[new Date(`${lastWork}T12:00:00Z`).getUTCDay()]}`;
}

/** The few things worth doing right now, most important first (max 3). Only real data — nothing is invented. */
export function startActions(i: ActionIn): Action[] {
  const out: Action[] = [];
  const red = i.insights.find(x => x.tone === "red");
  if (red) out.push({ id: "red", icon: "flag", tone: "red", prio: 95, title: red.title, sub: red.text, cta: "راجعها", href: red.href });
  if (i.withPlan !== null && i.reps > 0 && i.withPlan < i.reps) { const m = i.reps - i.withPlan; out.push({ id: "plans", icon: "plans", tone: "amber", prio: 90, title: `${counted(m, REPS)} بلا خطة للأسبوع القادم`, sub: "يُعدّ كل مندوب خطته ويرسلها إليك لاعتمادها", cta: "ذكّرهم", run: "remind" }); }
  const m = i.morning;
  if (m?.visits.idle.length) out.push({ id: "idle", icon: "reps", tone: "amber", prio: 60, title: `${counted(m.visits.idle.length, REPS)} بلا زيارات ${idleDay(m.date, m.yesterday)}`, sub: m.visits.idle.join("، "), cta: "المناديب", href: "/visits" });
  if (m && m.followupsToday > 0) out.push({ id: "fu", icon: "time", tone: "blue", prio: 50, title: `${m.followupsToday} متابعة مع أطباء اليوم`, sub: "مواعيد متابعة حُددت في الزيارات", cta: "فتح", href: "/visits?tab=visits" });
  return out.sort((a, b) => b.prio - a.prio).slice(0, 3);
}
