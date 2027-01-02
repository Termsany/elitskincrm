import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import RepHome from "./RepHome";

/** Rep home (the owner lands on /admin/status). */
export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // the sales manager starts on the team board, the owner on «Status» (his request, 2 Jan 2027)
  if (user.role === "admin") redirect(user.manager ? "/admin/team" : "/admin/status");
  const { query } = await import("@/lib/db");
  const onboarded = (await query("SELECT onboarded_at FROM users WHERE id=$1", [user.id])).rows[0]?.onboarded_at;
  // a new rep reads «دليل المندوب» once on his first login (the guide marks it read)
  if (!onboarded) redirect("/guide?first=1");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/">
    <RepHome />
  </AppShell>;
}
