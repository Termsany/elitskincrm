import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { hitRateLimitDb } from "@/lib/rate-limit";
import { pushSubscribeSchema, pushUnsubscribeSchema } from "@/lib/push";

/** Devices kept per user; enabling on another one drops the oldest. */
const MAX_DEVICES = 10;

/** Saves this device's push subscription for the signed-in user (a device that changes hands moves to the new user). */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rl = await hitRateLimitDb(`push-sub:${user.id}`, 20, 15 * 60 * 1000);
  if (!rl.allowed) return NextResponse.json({ error: "محاولات كثيرة، حاول لاحقًا" }, { status: 429 });
  const parsed = pushSubscribeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "بيانات الاشتراك غير صالحة" }, { status: 400 });
  const { endpoint, keys, replaces } = parsed.data;
  // a rotated subscription (service worker pushsubscriptionchange) takes the place of the old one
  if (replaces && replaces !== endpoint) await query("DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2", [replaces, user.id]);
  const ua = (req.headers.get("user-agent") ?? "").slice(0, 300);
  await query(`INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth, user_agent) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT (endpoint) DO UPDATE SET user_id=EXCLUDED.user_id, p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth,
      user_agent=EXCLUDED.user_agent, fail_count=0, created_at=now()`, [user.id, endpoint, keys.p256dh, keys.auth, ua]);
  await query(`DELETE FROM push_subscriptions WHERE user_id=$1 AND id NOT IN
    (SELECT id FROM push_subscriptions WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2)`, [user.id, MAX_DEVICES]);
  return NextResponse.json({ ok: true });
}

/** Removes this device's subscription — only when it belongs to the signed-in user. */
export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = pushUnsubscribeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "بيانات الاشتراك غير صالحة" }, { status: 400 });
  const r = await query("DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2", [parsed.data.endpoint, user.id]);
  return NextResponse.json({ ok: true, removed: r.rowCount ?? 0 });
}
