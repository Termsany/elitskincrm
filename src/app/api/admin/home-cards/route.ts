import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { CARD_DETAILS, cardDetail, homeCards, type CardDetail } from "@/lib/home-cards";
import { riyadhToday } from "@/lib/riyadh-day";

export const dynamic = "force-dynamic";
/** The home's cards: their figures, or with ?detail= the lists one card opens. The sales manager never gets the custody figures. */
export async function GET(req: Request) {
  const { user, denied } = await requireAdmin();
  if (denied) return denied;
  const detail = new URL(req.url).searchParams.get("detail"), today = riyadhToday(), owner = !user.manager;
  if (detail !== null && !(CARD_DETAILS as readonly string[]).includes(detail)) return NextResponse.json({ error: "بطاقة غير معروفة" }, { status: 400 });
  return NextResponse.json(detail ? await cardDetail(detail as CardDetail, today, owner) : await homeCards(today, owner), { headers: { "cache-control": "private, no-store" } });
}
