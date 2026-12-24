import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import Forecast from "./Forecast";

/** «التوقعات»: the month's running estimate from sales and opportunities, and the approved forecast against the actual sales. */
export default async function ForecastPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "sales_rep" && user.role !== "admin") redirect("/");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
    <PageTitle sub="تقدير إقفال الشهر من المبيعات الفعلية والفرص المفتوحة" actions={<Link href="/sales/opportunities" className="es-btn-soft">فرص البيع</Link>}>التوقعات</PageTitle>
    <Forecast />
  </AppShell>;
}
