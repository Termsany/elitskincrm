import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { stock } from "@/lib/stock";

/** «المخزون»: Daftra's balance per item beside its recent sales, read only. A rep gets the items of his own products. */
export async function GET() {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role !== "sales_rep" && u.role !== "admin") return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return NextResponse.json(await stock(u, riyadhToday()));
}
