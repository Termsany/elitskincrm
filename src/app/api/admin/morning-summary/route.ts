import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { inbox } from "@/lib/admin-dashboard";
import { morningSummary, morningText } from "@/lib/morning-summary";
import { riyadhToday } from "@/lib/visit-intel";
import { sendReports } from "@/lib/report-notify";
import { sendPaceNudge } from "@/lib/sales-pace-watch";
import { notify } from "@/lib/notifications/notify";
import { cronAuthorized } from "@/lib/cron-auth";

/**
 * Daily 08:00 Riyadh (reminder worker): the admins' morning summary, then the reports and pace messages of the day.
 * Once per person per day (unique index, migration 077).
 * GET: the worker (CRON_SECRET) or an admin — never re-sends. POST by an admin: a manual run that refreshes today's messages.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) { const u = await getCurrentUser(); if (!u || u.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 }); }
  return run(false);
}

export async function POST() {
  const u = await getCurrentUser();
  if (!u || u.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return run(true);
}

async function run(force: boolean) {
  const today = riyadhToday();
  const pending = (await inbox()).reduce((s, g) => s + g.count, 0);
  const m = await morningSummary(today, pending);
  const text = morningText(m);
  const { written } = await notify({ kind: "morning_summary", to: { group: "admins" }, message: text, url: "/admin", day: today, refresh: force });
  const [reports, pace] = await Promise.all([sendReports(today), sendPaceNudge(today)]);
  return NextResponse.json({ ok: true, sent: written, reports: reports.sent, pace: pace.sent, text, summary: m });
}
