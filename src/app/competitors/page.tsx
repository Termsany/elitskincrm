import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import BattleCards from "./BattleCards";

/**
 * «كيف ترد»: the rep's read-only battle cards for the competitors of his products. The owner and the sales manager open
 * the same card in «المبيعات ← المنافسون ← الملفات».
 */
export default async function CompetitorsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const id = (await searchParams).id;
  const pick = /^[0-9a-f-]{36}$/i.test(id || "") ? id : undefined;
  if (user.role === "admin") redirect(`/sales?tab=competitors&view=profiles${pick ? `&id=${pick}` : ""}`);
  if (user.role !== "sales_rep") redirect("/");
  return (
    <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
      <PageTitle sub="المنافسون لمنتجاتك وكيف ترد عليهم">كيف ترد</PageTitle>
      <BattleCards open={pick} />
    </AppShell>
  );
}
