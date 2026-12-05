import { getCurrentUser } from "@/lib/session";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import WorkPlanner from "./WorkPlanner";
import PlanningTabs from "@/components/PlanningTabs";

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const sp = await searchParams;
  const date = sp.date && /^20\d\d-\d\d-\d\d$/.test(sp.date) ? sp.date : "";
  const { query } = await import("@/lib/db");
  const reps = await query("SELECT id, name FROM users WHERE role='sales_rep' AND active=true ORDER BY name");
  const doctors = await query("SELECT id, name, clinic_name, city, classification FROM doctors WHERE status='active' ORDER BY name");
  const products = await query("SELECT id, name FROM products WHERE active=true ORDER BY sort_order, name");
  return (
    <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/plans">
      <PlanningTabs active="calendar" isAdmin={user.role === "admin"} />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold text-[var(--navy)]">الخطة · التقويم</h1>
        </div>
      </div>
      <WorkPlanner isAdmin={user.role === "admin"} currentUserId={user.id} reps={reps.rows as any} doctors={doctors.rows as any} products={products.rows as any} initialDate={date} />
    </AppShell>
  );
}
