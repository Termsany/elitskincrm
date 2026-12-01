import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { riyadhToday } from "@/lib/riyadh-day";
import { UUID_RE } from "@/lib/fmt";
import { salesPace } from "@/lib/sales-pace";

/** Daily pace view: targets vs actuals vs expected end-of-month per rep, with sources that could close the gap. */
export async function GET(req: Request) {
  const u = await getCurrentUser(); if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rep = new URL(req.url).searchParams.get("repId") || "";
  const scope = u.role === "admin" ? (UUID_RE.test(rep) ? rep : null) : u.id;
  return NextResponse.json(await salesPace(riyadhToday(), scope));
}
