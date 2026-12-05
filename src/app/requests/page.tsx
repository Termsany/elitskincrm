import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import RequestsClient from "./RequestsClient";
import { PageTitle } from "@/components/office/kit";

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ request?: string; view?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role === "admin") redirect("/admin/requests");
  const params = await searchParams;
  if (!params.request && params.view !== "full") redirect("/work");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/work">
    <PageTitle>طلباتي</PageTitle>
    <RequestsClient isAdmin={false} />
  </AppShell>;
}
