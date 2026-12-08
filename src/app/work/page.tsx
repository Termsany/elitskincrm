import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import WorkHubClient from "./WorkHubClient";
import HrRequestPanel from "@/components/hr/HrRequestPanel";
import DecisionsQueue from "@/components/DecisionsQueue";
import { PageTitle } from "@/components/ui";

export default async function WorkPage({ searchParams }: { searchParams: Promise<{ hr?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const isAdmin = user.role === "admin";
  const hr = /^[0-9a-f-]{36}$/i.test((await searchParams).hr || "") ? (await searchParams).hr : undefined;
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/work">
    <PageTitle>{isAdmin ? "القرارات والمتابعة" : "مركز العمل والطلبات"}</PageTitle>
    {/* the owner's one decisions queue; employee-request management (balances, payroll) stays on /admin/requests */}
    {isAdmin ? <DecisionsQueue /> : <HrRequestPanel focus={hr} />}
    <WorkHubClient isAdmin={isAdmin} />
  </AppShell>;
}
