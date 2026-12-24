import { NextResponse } from "next/server";
import { requireAdmin, requireOwner } from "@/lib/guard";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/riyadh-day";
import { MarketError, marketSizes, saveMarketSize } from "@/lib/market";

/** «حجم السوق»: the outside estimates with their sources; the owner and the sales manager read. */
export async function GET() {
  const { user, denied } = await requireAdmin();
  if (denied) return denied;
  const [rows, products] = await Promise.all([marketSizes(riyadhToday()), query<{ id: string; name: string }>("SELECT id::text id, name FROM products WHERE active ORDER BY sort_order, name")]);
  return NextResponse.json({ today: riyadhToday(), rows, products: products.rows, owner: !user.manager });
}

/** PUT: the owner adds an estimate, or corrects or retires one (id given). */
export async function PUT(req: Request) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  try { return NextResponse.json({ ok: true, id: await saveMarketSize(user.id, ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, riyadhToday()) }); }
  catch (e) { if (e instanceof MarketError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
}
