import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { cronAuthorized } from "@/lib/cron-auth";
import { notify } from "@/lib/notifications/notify";

const WINDOWS = `(VALUES ('calendar_24h', now()+interval '23 hours 45 minutes', now()+interval '24 hours', 'موعدك غدًا: '),
  ('calendar_1h', now()+interval '45 minutes', now()+interval '1 hour', 'موعدك بعد ساعة: '),
  ('calendar_15m', now(), now()+interval '16 minutes', 'موعدك بعد 15 دقيقة: ')) k(kind, window_start, window_end, prefix)`;

/** Every minute (reminder worker): reminders 24 hours, 1 hour and 15 minutes before a scheduled appointment, once each. */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const r = await query<{ id: string; owner_id: string; title: string; day: string; kind: "calendar_24h" | "calendar_1h" | "calendar_15m"; prefix: string }>(
    `SELECT e.id, e.owner_id, e.title, (e.starts_at AT TIME ZONE 'Asia/Riyadh')::date::text AS day, k.kind, k.prefix
     FROM calendar_events e CROSS JOIN LATERAL ${WINDOWS}
     WHERE e.status='scheduled' AND e.starts_at > k.window_start AND e.starts_at <= k.window_end`);
  let created = 0;
  for (const e of r.rows) {
    created += (await notify({ kind: e.kind, to: e.owner_id, message: `${e.prefix}${e.title}`, calendarEventId: e.id, day: e.day, url: `/calendar?date=${e.day}` })).created;
  }
  return NextResponse.json({ created });
}
