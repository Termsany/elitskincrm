import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { targetProducts } from "@/lib/sales-admin";
import { riyadhToday } from "@/lib/fmt";

/** The rep's own targets per product (set by the admin): units and amounts for the year and each month. */
export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const y = Number(new URL(req.url).searchParams.get("year")) || Number(riyadhToday().slice(0, 4));
  return NextResponse.json({ year: y, lines: u.role === "sales_rep" ? await targetProducts(y, u.id) : [] });
}
