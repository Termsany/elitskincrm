import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { battleCards } from "@/lib/competitor-profiles";

/**
 * The read-only battle cards. A rep gets the competitors of his own products (products.rep_id) with the talking points for
 * them and his own field reports only; the owner and the sales manager get every card. No edits, no proposals.
 */
export async function GET() {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (user.role === "sales_rep") return NextResponse.json(await battleCards(user.id, user.product_ids));
  if (user.role === "admin") return NextResponse.json(await battleCards(null, null));
  return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
}
