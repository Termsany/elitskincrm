import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { getCurrentUser } from "@/lib/session";
import { Status } from "./Status";

export const metadata = { title: "Status" };

export default async function StatusPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  // the visit report is the owner's alone, as the other visit PDFs are (lib/manager-scope)
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/status" slim>
    <Status canReport={!user.manager} />
  </AppShell>;
}
