import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { salesPace } from "@/lib/sales-pace";

export const dynamic = "force-dynamic";
/** The team's sales of each day of this month, for the home chart. Totals and targets come from /api/sales, not from here. */
export async function GET() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const today = riyadhToday(), p = await salesPace(today, null, { sources: false });
  return NextResponse.json({ today, daily: p.team.daily }, { headers: { "cache-control": "private, no-store" } });
}
