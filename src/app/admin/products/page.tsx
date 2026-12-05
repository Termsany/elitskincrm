import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import { PageTitle } from "@/components/office/kit";
import ProductsStudio from "./ProductsStudio";

export default async function AdminProductsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/products">
    <PageTitle sub="بيانات المنتج والبروشورات ونقاط الشرح والأداء. يصل كل تعديل إلى المناديب فورًا.">إدارة المنتجات</PageTitle>
    <ProductsStudio />
  </AppShell>;
}
