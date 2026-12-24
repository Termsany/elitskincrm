import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import Opportunities from "./Opportunities";

/** «فرص البيع»: what clinics are expected to order, apart from what Daftra has invoiced. Rep: his own; owner and sales manager: all. */
export default async function OpportunitiesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "sales_rep" && user.role !== "admin") redirect("/");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
    <PageTitle sub="ما يُنتظر أن تطلبه العيادات، مفصولًا عمّا صدر به فواتير في دفترة" actions={<><Link href="/sales/forecast" className="es-btn-soft">التوقعات</Link><Link href="/sales" className="es-btn-soft">المبيعات</Link></>}>فرص البيع</PageTitle>
    <Opportunities />
  </AppShell>;
}
