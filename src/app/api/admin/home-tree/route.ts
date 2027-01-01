import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { homeTree } from "@/lib/home-tree";
import { riyadhToday } from "@/lib/riyadh-day";

export const dynamic = "force-dynamic";
/** The home's tree: this month's sales, planned visits and class-A doctors by rep and product, day by day. */
export async function GET() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  return NextResponse.json(await homeTree(riyadhToday()), { headers: { "cache-control": "private, no-store" } });
}
