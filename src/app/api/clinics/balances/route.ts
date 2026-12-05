import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { clinicBalances } from "@/lib/clinic-balances";

/** Open Daftra balance per linked clinic for the clinic cards (same data the doctor page shows; no costs or suppliers). */
export async function GET() {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role !== "admin" && u.role !== "sales_rep") return NextResponse.json({ error: "غير مسموح" }, { status: 403 }); // sales manager: see manager-scope
  return NextResponse.json({ clinics: await clinicBalances(riyadhToday(), u.role === "admin" ? null : u.id).catch(() => []) });
}
