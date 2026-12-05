import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { reorderDue } from "@/lib/smart";
import { notify } from "@/lib/notifications/notify";
import { cronAuthorized } from "@/lib/cron-auth";
import { backfillInsights } from "@/lib/visit-insights";
import { riyadhToday } from "@/lib/visit-intel";

/**
 * Daily 07:55 Riyadh (reminder worker): analyse new visit notes, and tell each rep about due reorders. Once per rep per day (unique index, migration 077).
 * The month pace is not repeated here: the pace message comes once a day from lib/sales-pace-watch.
 * GET: the server timer (CRON_SECRET) or an admin — never re-sends. POST by an admin: a manual run that refreshes today's messages.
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
  const today = riyadhToday(), wd = new Date(`${today}T12:00:00Z`).getUTCDay();
  const analysed = await backfillInsights(1000);
  if (wd === 5 || wd === 6) return NextResponse.json({ ok: true, analysed, sent: 0, weekend: true });
  const reps = (await query<{ id: string }>("SELECT id FROM users WHERE role='sales_rep' AND active")).rows;
  let sent = 0;
  for (const r of reps) {
    if (!force && (await query("SELECT 1 FROM task_notifications WHERE user_id=$1 AND kind='smart_daily' AND notification_date=$2::date LIMIT 1", [r.id, today])).rowCount) continue; // skip the work; the index still guards the insert
    const hidden = new Set((await query<{ kind: string; ref: string }>("SELECT kind, ref FROM smart_dismissals WHERE user_id=$1 AND until >= $2::date", [r.id, today])).rows.map(x => `${x.kind}:${x.ref}`));
    const due = (await reorderDue(today, { repId: r.id, ahead: 5 })).filter(x => !hidden.has(`reorder:${x.clinic_id}`));
    if (!due.length) continue;
    sent += (await notify({ kind: "smart_daily", to: r.id, message: `💡 اليوم: ${due.length} عيادة اقترب موعد طلبها (${due.slice(0, 2).map(d => d.clinic_name).join("، ")})`, url: "/", day: today, refresh: force })).written;
  }
  return NextResponse.json({ ok: true, analysed, sent });
}
