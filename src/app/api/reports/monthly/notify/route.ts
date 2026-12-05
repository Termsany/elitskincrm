import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/fmt";
import { monthlyNotifications } from "@/lib/monthly-report-core";
import { notify } from "@/lib/notifications/notify";
import { cronAuthorized } from "@/lib/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server timer, on the 1st of each month (Authorization: Bearer CRON_SECRET; refused without it):
 * tells every active rep that his report for last month is ready, and every active admin / sales manager that the team's are.
 * At most one per person per month (unique index, migration 082), so a repeated run sends nothing new.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const today = riyadhToday();
  const people = (await query<{ id: string; role: string }>("SELECT id, role::text role FROM users WHERE active AND role::text IN ('sales_rep','admin','sales_manager')")).rows;
  const list = monthlyNotifications(today, people.filter(p => p.role === "sales_rep"), people.filter(p => p.role !== "sales_rep"));
  let sent = 0;
  for (const n of list) {
    sent += (await notify({ kind: "monthly_report", to: n.user_id, message: n.message, url: n.url, day: n.day })).created;
  }
  return NextResponse.json({ ok: true, sent, people: list.length });
}
