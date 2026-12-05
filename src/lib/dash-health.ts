import type { Morning } from "./morning-summary";
import type { DaftraPulse } from "./dash-daftra";
import { PACE_BEHIND_PCT } from "./pace-rules";

/** Admin home "health": one 0-100 score from three real signals, plus the weakest area to look at first. */
export type HealthIn = {
  salesPct: number | null;      // month-to-date sales as % of the month target
  expectedPct: number | null;   // where that should be today (day / days in month)
  coverage: Array<{ total: number; visited: number }>;
  quality: number | null;
};
export type HealthKey = "sales" | "visits" | "quality";
export type Chip = { key: HealthKey; label: string; value: number; score: number };
const NAME: Record<HealthKey, string> = { sales: "المبيعات", visits: "تغطية الأطباء", quality: "جودة الزيارات" };
const W: Record<HealthKey, number> = { sales: 0.4, visits: 0.3, quality: 0.3 };
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function healthScore(i: HealthIn) {
  const chips: Chip[] = [];
  if (i.salesPct !== null) chips.push({ key: "sales", label: NAME.sales, value: clamp(i.salesPct), score: clamp(i.expectedPct && i.expectedPct > 0 ? i.salesPct / i.expectedPct * 100 : i.salesPct) });
  const tot = i.coverage.reduce((s, c) => s + c.total, 0);
  if (tot > 0) { const v = clamp(i.coverage.reduce((s, c) => s + c.visited, 0) / tot * 100); chips.push({ key: "visits", label: NAME.visits, value: v, score: v }); }
  if (i.quality !== null) chips.push({ key: "quality", label: NAME.quality, value: clamp(i.quality), score: clamp(i.quality) });
  if (!chips.length) return { score: null as number | null, chips, weakest: null as Chip | null, headline: "لا توجد بيانات كافية بعد", note: "ابدأ بتسجيل الزيارات والفواتير لتظهر الصورة" };
  const w = chips.reduce((s, c) => s + W[c.key], 0);
  const score = clamp(chips.reduce((s, c) => s + c.score * W[c.key], 0) / w);
  const weakest = [...chips].sort((a, b) => a.score - b.score)[0];
  const headline = score >= 80 ? "الصورة العامة ممتازة" : score >= 60 ? "الصورة العامة جيدة" : score >= 40 ? "هناك بعض الجوانب تحتاج إلى عمل" : "هناك أمور مهمة تحتاج إلى تدخل";
  const note = weakest.score < 70 ? `يحتاج إلى انتباه: ${weakest.label}` : "جميع المؤشرات تسير بشكل جيد";
  return { score, chips, weakest, headline, note };
}
export const toneOf = (s: number) => s >= 75 ? "#1aa865" : s >= 50 ? "#e9a23b" : "#d64545";

export type Action = { id: string; icon: string; tone: "red" | "amber" | "blue"; prio: number; title: string; sub: string; cta: string; href?: string; run?: "remind" };
export type ActionIn = {
  manager: boolean;
  reps: number; withPlan: number | null; pendingTotal: number;
  insights: Array<{ tone: string; title: string; text: string; href: string }>; morning: Morning | null;
};

/** The few things worth doing right now, most important first (max 3). Only real data — nothing is invented. */
export function startActions(i: ActionIn): Action[] {
  const out: Action[] = [];
  const red = i.insights.find(x => x.tone === "red");
  if (red) out.push({ id: "red", icon: "flag", tone: "red", prio: 95, title: red.title, sub: red.text, cta: "راجعها", href: red.href });
  if (i.withPlan !== null && i.reps > 0 && i.withPlan < i.reps) { const m = i.reps - i.withPlan; out.push({ id: "plans", icon: "plans", tone: "amber", prio: 90, title: `${m} ${m === 1 ? "مندوب" : "مناديب"} بلا خطة للأسبوع القادم`, sub: "يُعدّ كل مندوب خطته ويرسلها إليك لاعتمادها", cta: "ذكّرهم", run: "remind" }); }
  const m = i.morning;
  if (m?.visits.idle.length) out.push({ id: "idle", icon: "reps", tone: "amber", prio: 60, title: `${m.visits.idle.length} بلا زيارات أمس`, sub: m.visits.idle.join("، "), cta: "المناديب", href: "/visits" });
  if (m && m.followupsToday > 0) out.push({ id: "fu", icon: "time", tone: "blue", prio: 50, title: `${m.followupsToday} متابعة مع أطباء اليوم`, sub: "مواعيد متابعة حُددت في الزيارات", cta: "فتح", href: "/visits?tab=visits" });
  return out.sort((a, b) => b.prio - a.prio).slice(0, 3);
}

export type Insight = { tone: "red" | "amber" | "green" | "blue"; icon: string; title: string; text: string; href: string };
/**
 * "Sales behind pace" from the Daftra pulse the home already loads: the month's run rate (sales so far ÷ days passed × days in month)
 * under PACE_BEHIND_PCT of the month target, after the first 3 days. Same threshold as lib/sales-pace. Pure.
 */
export function salesPaceInsight(f: DaftraPulse | null): Insight | null {
  if (!f?.configured || !f.plan?.target_revenue || f.day < 3) return null;
  const pct = Math.round(f.run_rate / f.plan.target_revenue * 100);
  if (pct >= PACE_BEHIND_PCT) return null;
  return { tone: "amber", icon: "💰", title: `المبيعات المتوقعة لنهاية الشهر ${pct}% من المستهدف`,
    text: `بالوتيرة الحالية تُغلق المبيعات عند ${Math.round(f.run_rate).toLocaleString("en-US")} ر.س؛ حدّ التأخر ${PACE_BEHIND_PCT}%`, href: "/sales" };
}
