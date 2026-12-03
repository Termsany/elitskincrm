import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { nextWeekStart, workDays } from "@/lib/auto-plan";
import { riyadhToday } from "@/lib/visit-intel";

/** Admin: remind every active rep with no plan for next week to send one (once a day per rep). The admin never builds the plan. */
export async function POST() {
  const u = await getCurrentUser();
  if (!u || u.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const today = riyadhToday(), ws = nextWeekStart(today), we = workDays(ws)[4];
  const reps = (await query<{ id: string; name: string }>(`SELECT u.id, u.name FROM users u WHERE u.role='sales_rep' AND u.active
    AND NOT EXISTS (SELECT 1 FROM plans p WHERE p.user_id=u.id AND p.status::text NOT IN ('rejected','draft') AND p.period_start<=$2::date AND p.period_end>=$1::date)
    ORDER BY u.name`, [ws, we])).rows;
  const sent: string[] = [];
  for (const r of reps) {
    const done = (await query("SELECT 1 FROM task_notifications WHERE user_id=$1 AND kind='plan_remind' AND notification_date=$2::date LIMIT 1", [r.id, today])).rowCount;
    if (done) continue;
    await query("INSERT INTO task_notifications(user_id,task_id,kind,message,action_url,notification_date) VALUES($1,NULL,'plan_remind',$2,'/plans',$3::date)",
      [r.id, `🗓️ المدير بانتظار خطتك للأسبوع القادم (من ${ws}) — رتّبها وأرسلها`, today]);
    sent.push(r.name);
  }
  return NextResponse.json({ sent, missing: reps.map(r => r.name) });
}
