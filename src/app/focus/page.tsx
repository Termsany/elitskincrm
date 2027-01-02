import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import FocusList from "./FocusList";

export default async function FocusPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return (
    <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/focus">
      <FocusList canEdit={user.role === "admin" && !user.manager} isRep={user.role === "sales_rep"} />
    </AppShell>
  );
}
