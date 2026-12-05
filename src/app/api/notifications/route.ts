import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { bellFeed, markAllRead, markSeen } from "@/lib/notifications/feed";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NO_STORE = { "cache-control": "private, no-store" };

/** The bell: live cards, rows that need the reader, and the last 30 days of updates. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await bellFeed(user), { headers: NO_STORE });
}

/**
 * { seen: true }: the bell was opened. { all: true }: mark every update read (rows that need the reader and snoozed rows stay).
 * { id }: mark one read. { snooze: id, days }: hide one until 08:00 Riyadh after `days` days; it then comes back and is pushed again.
 */
export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (body?.seen) { await markSeen(user); return NextResponse.json({ ok: true }); }
  if (body?.all) return NextResponse.json({ ok: true, marked: await markAllRead(user.id) });
  if (body?.snooze !== undefined) {
    const id = String(body.snooze), days = Math.min(Math.max(Number(body.days) || 1, 1), 7);
    if (!UUID.test(id)) return NextResponse.json({ error: "معرّف الإشعار غير صالح" }, { status: 400 });
    const r = await query(`UPDATE task_notifications SET status='snoozed', pushed_at=NULL,
        snoozed_until=(((now() AT TIME ZONE 'Asia/Riyadh')::date + $3::int + time '08:00') AT TIME ZONE 'Asia/Riyadh')
      WHERE id=$1 AND user_id=$2 AND is_read=false RETURNING snoozed_until`, [id, user.id, days]);
    if (!r.rows.length) return NextResponse.json({ error: "الإشعار غير موجود" }, { status: 404 });
    return NextResponse.json({ ok: true, until: r.rows[0].snoozed_until });
  }
  if (body?.id !== undefined) {
    const id = String(body.id);
    if (!UUID.test(id)) return NextResponse.json({ error: "معرّف الإشعار غير صالح" }, { status: 400 });
    const r = await query("UPDATE task_notifications SET is_read=true, read_at=COALESCE(read_at, now()) WHERE id=$1 AND user_id=$2 RETURNING id", [id, user.id]);
    if (!r.rows.length) return NextResponse.json({ error: "الإشعار غير موجود" }, { status: 404 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
}
