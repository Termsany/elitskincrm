import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { getCurrentUser } from "@/lib/session";
import OrderForm from "./OrderForm";

/** A new order, or one returned for changes (?edit=<id>). */
export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.manager) redirect("/orders"); // the manager approves orders, he does not enter them
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/orders">
    <OrderForm user={user.id} edit={(await searchParams).edit ?? null} />
  </AppShell>;
}
