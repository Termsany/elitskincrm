import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { custodyOf } from "@/lib/custody";
import { PageTitle } from "@/components/ui";
import CustodyView from "./CustodyView";

/** «عهدتي»: the rep's own custody, read-only (he confirms receipt). The owner works from the rep's profile. */
export default async function CustodyPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "sales_rep") redirect(user.role === "admin" && !user.manager ? "/admin/custody" : "/");
  const data = await custodyOf(user.id);
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/expenses">
    <PageTitle>عهدتي</PageTitle>
    <CustodyView data={data} />
  </AppShell>;
}
