import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { discountAlerts, reorderDue, salesPace } from "@/lib/smart";
import { nextWeekStart, weekDays } from "@/lib/plan-week-core";
import { riyadhToday } from "@/lib/visit-intel";
import { isDone, visitDay } from "@/lib/rep-metrics";

/** Smart lists: reorder-due clinics, sales pace (+ discount alerts for the admin). */
export async function GET() {
  const u = await getCurrentUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const today = riyadhToday(), ws = nextWeekStart(today), we = weekDays(ws)[4];
  if (u.role === "sales_rep") {
    const [reorder, pace, plan] = await Promise.all([reorderDue(today, { repId: u.id }), salesPace(today, u.id),
      query<{ id: string; status: string }>("SELECT id, status::text status FROM plans WHERE user_id=$1 AND status::text<>'rejected' AND period_start<=$3::date AND period_end>=$2::date ORDER BY created_at DESC LIMIT 1", [u.id, ws, we])]);
    // what the rep already hid, and when they last visited any doctor of each clinic group
    const hidden = new Set((await query<{ kind: string; ref: string }>("SELECT kind, ref FROM smart_dismissals WHERE user_id=$1 AND until >= $2::date", [u.id, today])).rows.map(r => `${r.kind}:${r.ref}`));
    const docIds = [...new Set(reorder.flatMap(r => r.doctors.map(d => d.id)))];
    const lastV = docIds.length ? new Map((await query<{ doctor_id: string; last: string }>(`SELECT v.doctor_id, max(${visitDay()})::text last FROM visits v
      WHERE v.sales_rep_id=$1 AND v.doctor_id = ANY($2::uuid[]) AND ${isDone()} GROUP BY 1`, [u.id, docIds])).rows.map(r => [r.doctor_id, r.last])) : new Map<string, string>();
    const items = reorder.filter(r => !hidden.has(`reorder:${r.clinic_id}`)).map(r => {
      const my = r.doctors.map(d => lastV.get(d.id)).filter(Boolean).sort().pop() || null;
      return { ...r, my_last_visit: my, visited_since_order: !!my && my > r.last };
    }).sort((a, b) => Number(a.visited_since_order) - Number(b.visited_since_order) || a.days_to - b.days_to);
    return NextResponse.json({ today, reorder: items, hiddenCount: reorder.length - items.length, pace: pace[0] || null, nextWeek: { start: ws, plan: plan.rows[0] || null } });
  }
  if (u.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const manager = !!u.manager;
  const [reorder, pace, discounts, plans] = await Promise.all([reorderDue(today), salesPace(today), manager ? Promise.resolve(null) : discountAlerts(60),
    query<{ n: number }>("SELECT count(DISTINCT user_id)::int n FROM plans WHERE status::text<>'rejected' AND period_start<=$2::date AND period_end>=$1::date", [ws, we])]);
  return NextResponse.json({ today, reorder, pace, discounts, nextWeek: { start: ws, withPlan: plans.rows[0]?.n || 0 } });
}

/** Admin: set the allowed discount % used by the discount alerts. */
export async function PUT(req: Request) {
  const u = await getCurrentUser();
  if (!u || u.role !== "admin" || u.manager) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const b = await req.json().catch(() => null) as { max_discount_pct?: number } | null;
  const v = Number(b?.max_discount_pct);
  if (!(v >= 0 && v <= 90)) return NextResponse.json({ error: "النسبة من 0 إلى 90" }, { status: 400 });
  await query("UPDATE fin_settings SET max_discount_pct=$1, updated_at=now()", [v]);
  return NextResponse.json({ ok: true });
}
