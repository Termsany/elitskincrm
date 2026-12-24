import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import CloseMonths from "./CloseMonths";

/** «إقفال الشهور»: the owner closes a month after it ends; the sales manager reads the state. */
export default async function ClosePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
    <PageTitle sub="إقفال الشهر يحفظ مبيعاته وأهدافه وتقريره التنفيذي كما هي يوم الإقفال، ويثبّت أهدافه حتى يُعاد فتحه" actions={<>{!user.manager && <Link href="/sales/compare" className="es-btn-soft">مقارنة قبل التغيير</Link>}<Link href="/sales" className="es-btn-soft">المبيعات</Link></>}>إقفال الشهور</PageTitle>
    <CloseMonths owner={!user.manager} />
  </AppShell>;
}
