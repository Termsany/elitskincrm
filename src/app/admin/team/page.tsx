import OrdersHome from "@/app/orders/OrdersHome";
import { getCurrentUser } from "@/lib/session";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import TeamBoard from "./TeamBoard";

export default async function TeamPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/team">
    <PageTitle sub="الشركة من الهدف، وكل مندوب بخطته ومبيعاته، والأطباء الذين يحتاجون تحركًا">متابعة الفريق</PageTitle>
    {user.manager && <div className="mb-4"><OrdersHome /></div>}
    <TeamBoard />
  </AppShell>;
}
