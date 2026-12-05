import { redirect } from "next/navigation";
import { activeReps } from "@/lib/reps";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { query } from "@/lib/db";
import ExpensesRep from "./ExpensesRep";
import ExpensesAdmin from "./ExpensesAdmin";
import { PageTitle } from "@/components/office/kit";

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.manager) redirect("/"); // expenses are the owner's and the reps' only
  const sp = await searchParams;
  const isAdmin = user.role === "admin";
  const doctors = isAdmin ? [] : (await query("SELECT id, name, clinic_name, city FROM doctors WHERE status IS DISTINCT FROM 'inactive' ORDER BY name LIMIT 2000")).rows;
  const reps = isAdmin ? await activeReps() : [];
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/expenses">
    <PageTitle>{isAdmin ? "المصروفات" : "مصروفاتي"}</PageTitle>
    {isAdmin ? <ExpensesAdmin reps={reps as Array<{ id: string; name: string }>} initialTab={["review", "all", "settings"].includes(sp.tab || "") ? sp.tab as "review" : "review"} />
      : <ExpensesRep doctors={doctors as Array<{ id: string; name: string; clinic_name: string | null; city: string | null }>} />}
  </AppShell>;
}
