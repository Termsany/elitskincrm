import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { inbox } from "@/lib/admin-dashboard";
import { morningSummary, morningText } from "@/lib/morning-summary";
import { riyadhToday } from "@/lib/visit-intel";
import { sendReports } from "@/lib/report-notify";
import { sendPaceNudge } from "@/lib/sales-pace-watch";
import { putDaily } from "@/lib/daily-notify";

const cronOk = (req: Request) => { const s = process.env.CRON_SECRET?.trim(); if (!s) return false; const a = Buffer.from(req.headers.get("authorization") ?? ""), e = Buffer.from(`Bearer ${s}`); return a.length === e.length && timingSafeEqual(a, e); };

/**
 * Daily 8 AM summary for admins as a notification, once per admin per day (unique index, migration 077).
 * GET: the server timer (CRON_SECRET) or an admin — never re-sends. POST by an admin: a manual run that re-sends (refreshes) today's summary.
 */
export async function GET(req: Request) {
  const viaCron = cronOk(req);
  if (!viaCron) { const u = await getCurrentUser(); if (!u || u.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 }); }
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
  const admins = (await query<{ id: string }>("SELECT id FROM users WHERE role='admin' AND active")).rows;
  let sent = 0;
  for (const a of admins) sent += await putDaily(a.id, "morning_summary", text, "/admin", today, { force });
  void sendReports(today);
  void sendPaceNudge(today);
  return NextResponse.json({ ok: true, sent, text, summary: m, brief: "started" });
}
