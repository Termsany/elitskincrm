import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { addFollowup, CollectionError, repCollection } from "@/lib/rep-collection";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** «التحصيل»: a rep's own open invoices, aged, with his follow-ups. The owner reads a rep's with ?rep=; the sales manager never sees balances. */
export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role === "sales_rep") return NextResponse.json(await repCollection(u.id, riyadhToday()));
  const rep = new URL(req.url).searchParams.get("rep") || "";
  if (u.role !== "admin" || u.manager) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  if (!UUID.test(rep)) return NextResponse.json({ error: "اختر المندوب" }, { status: 400 });
  return NextResponse.json(await repCollection(rep, riyadhToday()));
}

/** A rep records a call or a payment promise: {client_id, result, promise_date?, amount?, note?}. */
export async function POST(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  try { return NextResponse.json({ ok: true, ...(await addFollowup(u, (await req.json().catch(() => null)) ?? {}, riyadhToday())) }, { status: 201 }); }
  catch (e) { if (e instanceof CollectionError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
}
