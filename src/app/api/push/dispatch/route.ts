import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { dispatchPending } from "@/lib/push";

export const maxDuration = 120;
/** Scheduled (every minute, reminder worker): sends new in-app notifications to the owners' phones. */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  let total = { claimed: 0, delivered: 0, sent: 0, failed: 0, removed: 0 };
  // a few batches per call, so a burst (e.g. a notice to every rep) goes out within the minute
  for (let i = 0; i < 5; i++) {
    let r;
    try { r = await dispatchPending(); }
    catch (e) { console.error("push dispatch", e); return NextResponse.json({ error: "push dispatch failed", ...total }, { status: 500 }); }
    total = { claimed: total.claimed + r.claimed, delivered: total.delivered + r.delivered, sent: total.sent + r.sent, failed: total.failed + r.failed, removed: total.removed + r.removed };
    if (r.claimed < 200) break;
  }
  return NextResponse.json(total);
}
