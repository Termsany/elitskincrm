import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { compare } from "@/lib/sales-compare";

/** The owner only, read only: each month's sales today against the two decided rules (returns in their own month; unmatched items apart). */
export async function GET() {
  const { denied } = await requireOwner();
  if (denied) return denied;
  return NextResponse.json(await compare(riyadhToday()));
}
