import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { AppShell } from "@/components/AppShell";
import PlanningTabs, { type PlanTab } from "@/components/PlanningTabs";
import { UUID_RE } from "@/lib/fmt";
import { weekday, weekStartOf } from "@/lib/plan-week-core";
import WeekBoard from "./WeekBoard";
import TeamBoard from "./TeamBoard";
import CoverageBoard from "./CoverageBoard";
import MonthPrep from "./MonthPrep";
import PlanHistory from "./PlanHistory";
import ScoreBoard from "./ScoreBoard";
import ScoreCards from "@/components/ScoreCards";

type SP = { planId?: string; repId?: string; start?: string; view?: string; tab?: string };
const DAY = /^20\d\d-\d\d-\d\d$/;

export default async function PlansPage({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const sp = await searchParams;
  const isAdmin = user.role === "admin";
  const shell = (active: PlanTab, body: React.ReactNode) => (
    <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/plans">
      <PlanningTabs active={active} isAdmin={isAdmin} />
      {body}
    </AppShell>
  );
  if (sp.view === "list") return shell("history", <PlanHistory isAdmin={isAdmin} />);
  if (sp.tab === "month") return shell("month", <MonthPrep isAdmin={isAdmin} />);
  if (isAdmin && (sp.tab === "coverage" || sp.tab === "map")) return shell("coverage", <CoverageBoard />);
  // the admin ranks the reps in Reports → المناديب
  if (sp.tab === "score") { if (isAdmin) redirect("/admin/reports?view=reps"); return shell("score", <div className="space-y-4"><ScoreCards mine /><ScoreBoard /></div>); }

  // a link to one plan (notifications) opens its week: for the admin on that rep, for the rep in his own plan
  let start = sp.start && DAY.test(sp.start) && weekday(sp.start) === 0 ? sp.start : "";
  let repId = sp.repId && UUID_RE.test(sp.repId) ? sp.repId : "";
  if (sp.planId && UUID_RE.test(sp.planId)) {
    const p = (await query<{ user_id: string; ps: string }>("SELECT user_id, period_start::text ps FROM plans WHERE id=$1", [sp.planId])).rows[0];
    if (p && (isAdmin || p.user_id === user.id)) { start = weekStartOf(p.ps); repId = p.user_id; }
  }
  return isAdmin ? shell("team", <TeamBoard key={`${start}:${repId}`} initialStart={start} initialRep={repId} />)
    : shell("week", <WeekBoard key={start} initialStart={start} />);
}
