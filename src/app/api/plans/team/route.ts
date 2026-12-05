import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { teamWeek } from "@/lib/plan-week";
import { currentWeekStart, weekday } from "@/lib/plan-week-core";

/** Admin: the whole team's week, what needs a decision, and smart suggestions. */
export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const s = new URL(req.url).searchParams.get("start") || ""; const today = riyadhToday();
  const start = /^20\d\d-\d\d-\d\d$/.test(s) && weekday(s) === 0 ? s : currentWeekStart(today);
  return NextResponse.json(await teamWeek(start, today));
}
