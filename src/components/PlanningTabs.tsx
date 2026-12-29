import Link from "next/link";

export type PlanTab = "week" | "month" | "score" | "team" | "coverage" | "history" | "calendar";

/** Planning lives in one place. Rep: his plan, his score, plan history, calendar. Admin: the team's plans, coverage, plan history, calendar. */
export default function PlanningTabs({ active, isAdmin }: { active: PlanTab; isAdmin: boolean }) {
  const tabs: Array<[PlanTab, string, string]> = isAdmin
    ? [["team", "/plans", "خطط الفريق"], ["month", "/plans?tab=month", "تجهيز الشهر"], ["coverage", "/plans?tab=coverage", "التغطية"], ["history", "/plans?view=list", "سجل الخطط"], ["calendar", "/calendar", "التقويم"]]
    : [["week", "/plans", "خطتي"], ["month", "/plans?tab=month", "تجهيز الشهر"], ["score", "/plans?tab=score", "تقييمي"], ["history", "/plans?view=list", "سجل الخطط"], ["calendar", "/calendar", "التقويم"]];
  return <nav aria-label="الخطة" className="es-tabs mb-4">
    {tabs.map(([k, href, label]) => <Link key={k} href={href} aria-current={active === k ? "true" : undefined} className="es-tabpill">{label}</Link>)}
  </nav>;
}
