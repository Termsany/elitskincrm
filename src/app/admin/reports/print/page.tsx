import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import HubPrint from "./HubPrint";

// Printable report hub (browser "Save as PDF" renders Arabic correctly).
export default async function ReportPrintPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  return <HubPrint sp={new URLSearchParams(await searchParams)} manager={!!user.manager} />;
}
