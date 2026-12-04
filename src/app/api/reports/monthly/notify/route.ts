import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/fmt";
import { MONTHLY_REPORT_KIND, monthlyNotifications } from "@/lib/monthly-report-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cronOk = (req: Request) => { const s = process.env.CRON_SECRET?.trim(); if (!s) return false; const a = Buffer.from(req.headers.get("authorization") ?? ""), e = Buffer.from(`Bearer ${s}`); return a.length === e.length && timingSafeEqual(a, e); };

/**
 * Server timer, on the 1st of each month (Authorization: Bearer CRON_SECRET; refused without it):
 * tells every active rep that his report for last month is ready, and every active admin / sales manager that the team's are.
 * At most one per person per month (unique index, migration 082), so a repeated run sends nothing new.
 */
export async function GET(req: Request) {
  if (!cronOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const today = riyadhToday();
  const people = (await query<{ id: string; role: string }>("SELECT id, role::text role FROM users WHERE active AND role::text IN ('sales_rep','admin','sales_manager')")).rows;
  const list = monthlyNotifications(today, people.filter(p => p.role === "sales_rep"), people.filter(p => p.role !== "sales_rep"));
  let sent = 0;
  for (const n of list) {
    const r = await query(`INSERT INTO task_notifications(user_id, task_id, kind, message, action_url, notification_date, entity_type)
      VALUES($1, NULL, $2, $3, $4, $5::date, 'monthly_report')
      ON CONFLICT (user_id, kind, notification_date)
        WHERE kind = 'monthly_report' AND task_id IS NULL AND plan_id IS NULL AND calendar_event_id IS NULL AND notification_date IS NOT NULL
      DO NOTHING RETURNING id`, [n.user_id, MONTHLY_REPORT_KIND, n.message, n.url, n.day]);
    sent += r.rowCount ?? 0;
  }
  return NextResponse.json({ ok: true, sent, people: list.length });
}
