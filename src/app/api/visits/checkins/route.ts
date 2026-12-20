import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireUser } from "@/lib/guard";
import { accountMismatch } from "@/lib/account-check";
import { canCreateVisit } from "@/lib/permissions";
import { checkinSchema } from "@/lib/validation";
import { checkinTime, openCheckins, recordCheckin } from "@/lib/visit-checkins";
import { riyadhToday } from "@/lib/riyadh-day";

const db = { query };

/** Today's check-ins of the rep still waiting for their visit («زيارات بانتظار الإكمال»). */
export async function GET() {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (!canCreateVisit(user.role)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return NextResponse.json({ checkins: await openCheckins(db, user.id, riyadhToday()) });
}

/** One tap at the clinic: time + GPS for a doctor. Idempotent by the phone's clientKey (offline check-ins are re-sent). */
export async function POST(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (!canCreateVisit(user.role)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const moved = accountMismatch(req, user.id);
  if (moved) return moved;
  const parsed = checkinSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "بيانات الحضور غير صحيحة" }, { status: 400 });
  const { checkedInAt, ...x } = parsed.data;
  const t = checkinTime(checkedInAt);
  if (t.error !== undefined) return NextResponse.json({ error: t.error }, { status: 400 });
  const r = await recordCheckin(db, user.id, { ...x, at: t.at });
  if (!r) return NextResponse.json({ error: "الطبيب غير موجود أو لم يعد متاحًا" }, { status: 404 });
  return NextResponse.json({ checkin: r.checkin }, { status: r.created ? 201 : 200 });
}
