import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import { viewerOf } from "@/lib/coaching-core";
import { repCoaching } from "@/lib/coaching";
import RepCoaching from "@/components/coaching/RepCoaching";

/** «تطويري»: the rep's shared coaching rides, his competencies over time and his agreed actions. Coaches work from the rep's profile. */
export default async function MyCoachingPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const v = viewerOf(user);
  if (!v) redirect("/");
  if (v.kind !== "rep") redirect("/admin/reps");
  const data = await repCoaching(v.id, v);
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/coaching">
    <PageTitle>تطويري</PageTitle>
    <RepCoaching data={JSON.parse(JSON.stringify(data))} />
  </AppShell>;
}
