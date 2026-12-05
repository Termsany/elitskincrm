import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { hitRateLimitDb } from "@/lib/rate-limit";
import { sendTestPush } from "@/lib/push";

/** Sends a test notification to the signed-in user's own devices. */
export async function POST() {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const rl = await hitRateLimitDb(`push-test:${user.id}`, 5, 10 * 60 * 1000);
  if (!rl.allowed) return NextResponse.json({ error: "محاولات كثيرة، حاول لاحقًا" }, { status: 429 });
  try {
    const r = await sendTestPush(user.id);
    if (!r.devices) return NextResponse.json({ error: "لا يوجد جهاز مفعّل لديه الإشعارات" }, { status: 404 });
    if (!r.sent) return NextResponse.json({ error: "تعذّر إرسال الإشعار التجريبي — فعّل الإشعارات مجددًا" }, { status: 502 });
    return NextResponse.json({ ok: true, ...r });
  } catch (e) { console.error("push test", e); return NextResponse.json({ error: "تعذّر إرسال الإشعار التجريبي" }, { status: 500 }); }
}
