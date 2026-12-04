import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { daftraConfigured, syncDaftra } from "@/lib/daftra";
import { query } from "@/lib/db";
import { cronAuthorized } from "@/lib/push-cron";
import { riyadhToday } from "@/lib/riyadh-day";
import { daftraAlertMessage, syncNeedsAlert, type SyncState } from "@/lib/daftra-schedule";

export const maxDuration = 300;
/** Admin-triggered sync with Daftra (waits for completion). */
export async function POST() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!daftraConfigured()) return NextResponse.json({ error: "ربط دفترة غير مُعدّ على السيرفر" }, { status: 503 });
  try { return NextResponse.json(await syncDaftra()); }
  catch (e) { console.error("daftra sync", e); return NextResponse.json({ error: "تعذرت المزامنة مع دفترة — حاول بعد قليل" }, { status: 502 }); }
}

/** The scheduled sync stops waiting after this long (the sync itself carries on in the background). */
const WAIT_MS = 270_000;
/** Scheduled hourly sync (reminder worker, bearer CRON_SECRET). Alerts active admins at most once a day when it keeps failing. */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!daftraConfigured()) return NextResponse.json({ skipped: "not_configured" });
  let outcome: "ok" | "failed" | "timeout" = "ok";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const done = await Promise.race([
      syncDaftra().then(() => true),
      new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), WAIT_MS); }),
    ]);
    if (!done) outcome = "timeout";
  } catch (e) {
    outcome = "failed";
    console.error("scheduled daftra sync", e);
  } finally { clearTimeout(timer); }
  let alerted = 0;
  try {
    const s = (await query<SyncState>("SELECT ok, last_ok_at FROM daftra_sync WHERE id=1")).rows[0];
    if (syncNeedsAlert(s)) {
      const r = await query(`INSERT INTO task_notifications(user_id, task_id, kind, message, action_url, notification_date)
        SELECT u.id, NULL, 'daftra_sync_failed', $1, '/sales?tab=settings', $2::date FROM users u WHERE u.role='admin' AND u.active
        ON CONFLICT (user_id, notification_date) WHERE kind = 'daftra_sync_failed' AND notification_date IS NOT NULL DO NOTHING`,
        [daftraAlertMessage(s?.last_ok_at ?? null), riyadhToday()]);
      alerted = r.rowCount ?? 0;
    }
  } catch (e) { console.error("daftra sync alert", e); }
  return NextResponse.json({ outcome, alerted }, { status: outcome === "ok" ? 200 : 502 });
}
