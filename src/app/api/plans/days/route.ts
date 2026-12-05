import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { ADMIN_PLAN_EDIT_ERROR, DAY_RE, riyadhToday } from "@/lib/agenda";
import { isClosedDay } from "@/lib/plan-week-core";

/** Rep: open a Friday or Saturday of his plan (it then takes visits like a work day), or close it again while it has none. No approval needed. */
async function guard(req: Request): Promise<NextResponse | { userId: string; date: string }> {
  const u = await getCurrentUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (u.role === "admin") return NextResponse.json({ error: ADMIN_PLAN_EDIT_ERROR }, { status: 403 });
  const b = await req.json().catch(() => null) as { date?: unknown } | null;
  const date = typeof b?.date === "string" ? b.date : "";
  if (!DAY_RE.test(date) || !isClosedDay(date)) return NextResponse.json({ error: "يُفتح يوم الجمعة أو السبت فقط" }, { status: 400 });
  if (date < riyadhToday()) return NextResponse.json({ error: "لا يمكن تعديل يوم مضى" }, { status: 400 });
  return { userId: u.id, date };
}

export async function POST(req: Request) {
  const g = await guard(req); if (g instanceof NextResponse) return g;
  await query(`INSERT INTO plan_open_days(user_id, day) VALUES($1,$2) ON CONFLICT DO NOTHING`, [g.userId, g.date]);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const g = await guard(req); if (g instanceof NextResponse) return g;
  const r = await query(`DELETE FROM plan_open_days o WHERE o.user_id=$1 AND o.day=$2::date AND NOT EXISTS (SELECT 1 FROM plan_items pi JOIN plans p ON p.id=pi.plan_id
      WHERE p.user_id=o.user_id AND p.status::text<>'rejected' AND pi.planned_date=o.day)`, [g.userId, g.date]);
  if (!r.rowCount) {
    const has = await query(`SELECT 1 FROM plan_open_days WHERE user_id=$1 AND day=$2::date`, [g.userId, g.date]);
    if (has.rowCount) return NextResponse.json({ error: "احذف زيارات هذا اليوم أو انقلها أولًا" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
