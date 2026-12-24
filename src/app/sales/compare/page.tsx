import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import CompareView from "./CompareView";

/** «مقارنة قبل التغيير»: the owner reads what two decided rules would change, month by month. Read only. */
export default async function ComparePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin" || user.manager) redirect("/sales");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
    <PageTitle sub="للقراءة فقط: لا يتغير أي رقم في البرنامج حتى توافق على تطبيق القاعدتين" actions={<Link href="/sales" className="es-btn-soft">المبيعات</Link>}>مقارنة قبل التغيير</PageTitle>
    <CompareView />
  </AppShell>;
}
