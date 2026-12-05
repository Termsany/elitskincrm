import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import RequestsClient from "../../requests/RequestsClient";
import DoctorRequestsClient from "./DoctorRequestsClient";
import HrAdminBoard from "@/components/hr/HrAdminBoard";
import { PageTitle } from "@/components/office/kit";

export default async function AdminRequestsPage({ searchParams }: { searchParams: Promise<{ hr?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  const hrId = (await searchParams).hr;
  const hr = /^[0-9a-f-]{36}$/i.test(hrId || "") ? hrId : undefined;
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/requests">
    <PageTitle actions={<a href="#doctor-requests" className="es-btn-soft !min-h-10 text-[13px]">طلبات الأطباء والعيادات</a>}>الطلبات والإجازات</PageTitle>
    {!user.manager && <HrAdminBoard focus={hr} />}
    <h2 className="mb-3 mt-8 text-[17px] font-semibold text-[var(--ink)]">الطلبات العامة والمستندات</h2>
    <RequestsClient isAdmin={true} />
    <section id="doctor-requests" className="scroll-mt-24 pt-4">
      <DoctorRequestsClient />
    </section>
  </AppShell>;
}
