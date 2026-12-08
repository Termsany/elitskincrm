import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { riyadhToday } from "@/lib/riyadh-day";
import { runSystemWatch } from "@/lib/app-health";

/** The owner's daily system watch (lib/app-health): errors digest and stale backups. Reminder worker only (CRON_SECRET). */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return NextResponse.json({ ok: true, ...(await runSystemWatch(riyadhToday())) });
}
