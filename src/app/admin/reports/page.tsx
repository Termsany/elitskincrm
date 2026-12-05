import { getCurrentUser } from "@/lib/session";
import { activeReps } from "@/lib/reps";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import ReportsHub from "./ReportsHub";
import { PageTitle } from "@/components/office/kit";
import { aiStatus } from "@/lib/ai-provider";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  const sp = new URLSearchParams(Object.entries(await searchParams).flatMap(([k, v]) => typeof v === "string" ? [[k, v]] : []));
  const { query } = await import("@/lib/db");
  const [reps, cities, ai] = await Promise.all([
    activeReps(),
    query<{ city: string }>("SELECT DISTINCT btrim(city) city FROM doctors WHERE btrim(COALESCE(city,''))<>'' ORDER BY 1"),
    aiStatus().catch(() => ({ configured: false })),
  ]);
  return (
    <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/reports">
      <PageTitle>التقارير</PageTitle>
      <ReportsHub reps={reps} cities={cities.rows.map(r => r.city)} manager={!!user.manager} ai={ai.configured} aiSetup={!user.manager} search={sp.toString()} />
    </AppShell>
  );
}
