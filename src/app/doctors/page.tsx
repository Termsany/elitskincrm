import { getCurrentUser } from "@/lib/session";
import { activeReps } from "@/lib/reps";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import DoctorsHub from "./DoctorsHub";
import { UUID_RE } from "@/lib/fmt";
import { MAX_LINK_IDS } from "@/lib/owner-alerts-core";

export default async function DoctorsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const sp = await searchParams;
  const reps = user.role === "admin" ? await activeReps() : [];
  const tab = ["doctors", "focus", "clinics", "insights", "requests", "merge", "import"].includes(sp.tab || "") ? sp.tab as "doctors" : "doctors";
  return (
    <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/doctors">
      <DoctorsHub isAdmin={user.role === "admin"} canLink={user.role === "admin" && !user.manager} accounts={!user.manager} reps={reps as any} initialQ={sp.q || ""} initialTab={tab} initialTag={sp.tag || ""}
        initialIds={(sp.ids || "").split(",").filter(id => UUID_RE.test(id)).slice(0, MAX_LINK_IDS)} initialRepId={reps.some(r => r.id === sp.repId) ? sp.repId : ""} />
    </AppShell>
  );
}
