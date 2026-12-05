import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import WorkHubClient from "./WorkHubClient";
import HrRequestPanel from "@/components/hr/HrRequestPanel";
import HrAdminBoard from "@/components/hr/HrAdminBoard";
import { PageTitle } from "@/components/office/kit";

export default async function WorkPage({ searchParams }: { searchParams: Promise<{ hr?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const isAdmin = user.role === "admin";
  const hr = /^[0-9a-f-]{36}$/i.test((await searchParams).hr || "") ? (await searchParams).hr : undefined;
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/work">
    <PageTitle>مركز العمل والطلبات</PageTitle>
    <div>{isAdmin ? (!user.manager && <HrAdminBoard focus={hr} />) : <HrRequestPanel focus={hr} />}</div>
    <WorkHubClient isAdmin={isAdmin} />
  </AppShell>;
}
