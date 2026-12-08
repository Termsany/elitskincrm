import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { cronAuthorized } from "@/lib/cron-auth";
import { riyadhToday } from "@/lib/visit-intel";
import { weekday } from "@/lib/plan-week-core";
import { runOwnerAlerts } from "@/lib/owner-alerts";

/**
 * The owner's morning digests (lib/owner-alerts): A doctors not visited and sales opportunities. Daily 08:05 Riyadh
 * (reminder worker), Sunday to Thursday: the reps do not visit on Friday and Saturday.
 * GET: the worker (CRON_SECRET only) — never re-sends. POST: the owner, a manual run that refreshes today's digests.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return run(false);
}

export async function POST() {
  const { denied } = await requireOwner();
  if (denied) return denied;
  return run(true);
}

async function run(force: boolean) {
  const today = riyadhToday(), wd = weekday(today);
  if (wd === 5 || wd === 6) return NextResponse.json({ ok: true, weekend: true });
  return NextResponse.json({ ok: true, ...(await runOwnerAlerts(today, force)) });
}
