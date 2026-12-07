import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { UUID_RE } from "@/lib/fmt";
import { riyadhToday } from "@/lib/riyadh-day";
import { viewerOf } from "@/lib/coaching-core";
import { rideDetail } from "@/lib/coaching";
import RideClient from "@/components/coaching/RideClient";

/** One field coaching ride: the coach's editor, or the report as the rep (or another viewer) reads it. */
export default async function RidePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const v = viewerOf(user);
  if (!v) redirect("/");
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const ride = await rideDetail(id, v);
  if (!ride) notFound();
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active={v.kind === "rep" ? "/coaching" : "/admin/reps"}>
    <RideClient ride={JSON.parse(JSON.stringify(ride))} today={riyadhToday()} />
  </AppShell>;
}
