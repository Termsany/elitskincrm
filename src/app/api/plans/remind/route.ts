import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { nextWeekStart, weekDays } from "@/lib/plan-week-core";
import { riyadhToday } from "@/lib/visit-intel";
import { notify } from "@/lib/notifications/notify";

/** Admin: remind every active rep with no plan for next week to send one (once a day per rep). The admin never builds the plan. */
export async function POST() {
  const u = await getCurrentUser();
  if (!u || u.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const today = riyadhToday(), ws = nextWeekStart(today), we = weekDays(ws)[4];
  const reps = (await query<{ id: string; name: string }>(`SELECT u.id, u.name FROM users u WHERE u.role='sales_rep' AND u.active
    AND NOT EXISTS (SELECT 1 FROM plans p WHERE p.user_id=u.id AND p.status::text NOT IN ('rejected','draft') AND p.period_start<=$2::date AND p.period_end>=$1::date)
    ORDER BY u.name`, [ws, we])).rows;
  const sent: string[] = [];
  for (const r of reps) {
    if ((await notify({ kind: "plan_remind", to: r.id, message: `🗓️ المدير بانتظار خطتك للأسبوع القادم (من ${ws}) — رتّبها وأرسلها`, url: "/plans", day: today })).written) sent.push(r.name);
  }
  return NextResponse.json({ sent, missing: reps.map(r => r.name) });
}
