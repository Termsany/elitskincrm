import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { getCurrentUser } from "@/lib/session";
import PricesClient from "./PricesClient";

/** «مرجع الأسعار»: each item's price and lowest price, read from Daftra. */
export default async function OrderPricesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/orders">
    <PricesClient owner={user.role === "admin" && !user.manager} />
  </AppShell>;
}
