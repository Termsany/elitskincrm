import { getCurrentUser } from "@/lib/session";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import FollowUp from "./FollowUp";

export default async function FollowUpPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/followup">
    <PageTitle sub="نبض الأسبوع والتنبيهات والبيانات الناقصة وآخر النشاط">المتابعة</PageTitle>
    <FollowUp />
  </AppShell>;
}
