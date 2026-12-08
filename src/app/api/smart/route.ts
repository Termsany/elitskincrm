import { NextResponse } from "next/server";
import { requireOwner, requireUser } from "@/lib/guard";
import { query } from "@/lib/db";
import { discountAlerts, reorderDue, salesPace } from "@/lib/smart";
import { nextWeekStart, weekDays } from "@/lib/plan-week-core";
import { riyadhToday } from "@/lib/visit-intel";

/** Admin smart lists: reorder-due clinics, sales pace, discount alerts (owner) and how many reps have next week's plan. */
export async function GET() {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const today = riyadhToday(), ws = nextWeekStart(today), we = weekDays(ws)[4];
  if (u.role !== "admin") return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const manager = !!u.manager;
  const [reorder, pace, discounts, plans] = await Promise.all([reorderDue(today), salesPace(today), manager ? Promise.resolve(null) : discountAlerts(60),
    query<{ n: number }>("SELECT count(DISTINCT user_id)::int n FROM plans WHERE status::text<>'rejected' AND period_start<=$2::date AND period_end>=$1::date", [ws, we])]);
  return NextResponse.json({ today, reorder, pace, discounts, nextWeek: { start: ws, withPlan: plans.rows[0]?.n || 0 } });
}

/** Admin: set the allowed discount % used by the discount alerts. */
export async function PUT(req: Request) {
  const { denied } = await requireOwner();
  if (denied) return denied;
  const b = await req.json().catch(() => null) as { max_discount_pct?: number } | null;
  const v = Number(b?.max_discount_pct);
  if (!(v >= 0 && v <= 90)) return NextResponse.json({ error: "النسبة من 0 إلى 90" }, { status: 400 });
  await query("INSERT INTO sales_settings(id, max_discount_pct, updated_at) VALUES(1, $1, now()) ON CONFLICT (id) DO UPDATE SET max_discount_pct=$1, updated_at=now()", [v]);
  return NextResponse.json({ ok: true });
}
