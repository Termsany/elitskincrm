import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { visitCounts } from "@/lib/rep-metrics";

/** The rep's month at a glance: done visits and how many of them had a result (rep-metrics.visitCounts). */
export async function GET() {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const today = riyadhToday(), m1 = `${today.slice(0, 7)}-01`;
  const c = (await visitCounts([u.id], m1, today))[0];
  return NextResponse.json({ today, visits: c?.done ?? 0, result: c?.productive ?? 0 });
}
