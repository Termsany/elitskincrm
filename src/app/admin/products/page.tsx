import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import Link from "next/link";
import { PageTitle } from "@/components/ui";
import { Icon } from "@/components/Icon";
import ProductsStudio from "./ProductsStudio";

export default async function AdminProductsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/products">
    <PageTitle actions={<Link href="/sales?tab=competitors&view=catalog" className="es-btn-soft"><Icon name="flag" size={16} />المنتجات المنافسة</Link>} sub="بيانات المنتج والبروشورات ونقاط الشرح والأداء. يصل كل تعديل إلى المناديب فورًا.">إدارة المنتجات</PageTitle>
    <ProductsStudio />
  </AppShell>;
}
