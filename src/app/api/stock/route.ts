import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { stock } from "@/lib/stock";

/** «المخزون»: Daftra's balance per item beside its recent sales, read only and for the owner only (his decision, 31 Dec 2026). */
export async function GET() {
  const { user: u, denied } = await requireOwner();
  if (denied) return denied;
  return NextResponse.json(await stock(u, riyadhToday()));
}
