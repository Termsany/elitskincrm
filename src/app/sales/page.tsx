import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import { daftraConfigured, syncIfStale } from "@/lib/daftra";
import { Note, PageTitle } from "@/components/office/kit";
import SalesHub from "./SalesHub";
import FinanceHub from "../daftra-sales/FinanceHub";

/** One sales page. The admin gets Daftra sales, team, goals, month plan and settings together;
 *  the sales manager keeps the team console (no company money); a rep sees their own targets and sales. */
export default async function SalesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "sales_rep" && user.role !== "admin") redirect("/");
  const full = user.role === "admin" && !user.manager && daftraConfigured();
  if (full) await syncIfStale(60);
  return (
    <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
      <PageTitle>المبيعات</PageTitle>
      {user.role === "admin" && !user.manager && !daftraConfigured() && <Note tone="bad">
        <b className="font-semibold">أرقام دفترة غير ظاهرة لأن الربط بدفترة غير مُعدّ على الخادم.</b>
        <div>يجب ضبط <span dir="ltr">DAFTRA_SUBDOMAIN</span> و <span dir="ltr">DAFTRA_API_KEY</span> في ملف <span dir="ltr">.env</span> على الخادم ثم تحديث البرنامج.</div>
      </Note>}
      {full ? <FinanceHub subdomain={process.env.DAFTRA_SUBDOMAIN || ""} /> : <SalesHub isAdmin={user.role === "admin"} />}
    </AppShell>
  );
}
