import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { getCurrentUser } from "@/lib/session";
import OrdersClient from "./OrdersClient";

/** «الأوردرات»: every order and the step it is in, for the reps, the manager and the owner. */
export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/orders">
    <OrdersClient first={(await searchParams).order ?? null} />
  </AppShell>;
}
