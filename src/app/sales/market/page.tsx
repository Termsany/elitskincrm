import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import Market from "./Market";

/** «حجم السوق»: outside estimates with their sources. The owner keeps them; the sales manager reads. */
export default async function MarketPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
    <PageTitle sub="تقديرات خارجية بمصدرها وتاريخ قراءتها. الحصة لا تظهر إلا لتقدير اعتُمد نطاقه مطابقًا لمبيعات الشركة" actions={<Link href="/sales" className="es-btn-soft">المبيعات</Link>}>حجم السوق</PageTitle>
    <Market />
  </AppShell>;
}
