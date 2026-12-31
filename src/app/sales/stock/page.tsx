import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import Stock from "./Stock";

/** «المخزون»: what Daftra holds per item and how many days it covers at the recent rate of sales. Read only. */
export default async function StockPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin" || user.manager) redirect("/sales"); // the stock is the owner's alone (his decision, 31 Dec 2026)
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
    <PageTitle sub="رصيد الأصناف كما هو في دفترة، وعدد الأيام التي يكفيها بمعدل البيع الأخير" actions={<Link href="/sales" className="es-btn-soft">المبيعات</Link>}>المخزون</PageTitle>
    <Stock />
  </AppShell>;
}
