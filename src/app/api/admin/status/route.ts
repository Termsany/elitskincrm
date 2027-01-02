import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { statusData } from "@/lib/status";
import { riyadhToday } from "@/lib/riyadh-day";

export const dynamic = "force-dynamic";
/** «Status»: sales against target, and the visits against the plan for today and the four working days before it. */
export async function GET() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  return NextResponse.json(await statusData(riyadhToday()), { headers: { "cache-control": "private, no-store" } });
}
