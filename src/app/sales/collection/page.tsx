import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import { activeReps } from "@/lib/reps";
import CollectionView from "./CollectionView";

/** «التحصيل»: a rep follows his customers' open invoices; the owner reads any rep's. The sales manager never sees balances. */
export default async function CollectionPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "sales_rep" && (user.role !== "admin" || user.manager)) redirect("/sales");
  const reps = user.role === "admin" ? (await activeReps()).map(r => ({ id: r.id, name: r.name })) : [];
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
    <PageTitle sub={user.role === "sales_rep" ? "فواتير عملائك المفتوحة بنصيب منتجك، مرتبة بالأقدم استحقاقًا" : "ما يتابعه كل مندوب من فواتير عملائه المفتوحة"} actions={<Link href="/sales" className="es-btn-soft">المبيعات</Link>}>التحصيل</PageTitle>
    <CollectionView rep={user.role === "sales_rep"} reps={reps} />
  </AppShell>;
}
