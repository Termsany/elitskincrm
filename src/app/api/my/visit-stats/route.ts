import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { riyadhToday } from "@/lib/riyadh-day";
import { visitCounts } from "@/lib/rep-metrics";

/** The rep's month at a glance: done visits and how many of them had a result (rep-metrics.visitCounts). */
export async function GET() {
  const u = await getCurrentUser(); if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const today = riyadhToday(), m1 = `${today.slice(0, 7)}-01`;
  const c = (await visitCounts([u.id], m1, today))[0];
  return NextResponse.json({ today, visits: c?.done ?? 0, result: c?.productive ?? 0 });
}
