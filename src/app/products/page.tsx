import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import { PageTitle } from "@/components/office/kit";
import ProductsShowroom from "./ProductsShowroom";

export default async function ProductsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role === "admin" && !user.manager) redirect("/admin/products"); // the sales manager gets the showroom
  const { query } = await import("@/lib/db");
  const doctors = await query("SELECT id, name, clinic_name, city FROM doctors WHERE status='active' ORDER BY name");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/products">
    <PageTitle>المنتجات</PageTitle>
    <ProductsShowroom doctors={doctors.rows as any} canVisit={user.role === "sales_rep"} />
  </AppShell>;
}
