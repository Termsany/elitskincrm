import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { alertCount, staleDoctors } from "@/lib/my-alerts";
import { dueFollowupDoctorsSql } from "@/lib/followups";
import { countedPlan, isDone, visitDay } from "@/lib/rep-metrics";
import { HR_KINDS } from "@/lib/hr";
import { ACTION_CARDS, ACTION_CENTER_SQL, actionCenterValues, type ActionKind } from "@/lib/admin-action-center";

export const dynamic = "force-dynamic";
export type LiveItem = { key: string; icon: string; text: string; href: string; count: number; tone: "red" | "amber" | "teal" };

const one = async (sql: string, vals: unknown[]) => (await query<{ n: number }>(sql, vals).catch(() => ({ rows: [{ n: 0 }] }))).rows[0]?.n ?? 0;
const TODAY = "(now() AT TIME ZONE 'Asia/Riyadh')::date";

/** "Needs you now": counted live from the data, so an item disappears by itself once it is dealt with. */
export async function GET() {
  const u = await getCurrentUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const items: LiveItem[] = [];

  if (u.role === "admin") {
    const snap = (await query<{ counts: Record<ActionKind, number> }>(ACTION_CENTER_SQL, actionCenterValues(u.manager ? HR_KINDS : [])).catch(() => ({ rows: [] }))).rows[0];
    const icons: Record<ActionKind, string> = { pendingPlans: "🗓", pendingDoctorRequests: "🩺", activeServiceRequests: "📨", overdueTasks: "⏰", overdueFollowups: "🔁" };
    for (const c of ACTION_CARDS) {
      const n = snap?.counts?.[c.key] ?? 0;
      if (n) items.push({ key: c.key, icon: icons[c.key], text: c.label, href: c.href, count: n, tone: c.key === "pendingPlans" || c.key === "overdueTasks" ? "red" : "amber" });
    }
    if (!u.manager) { // rep expenses and password resets are the owner's
      const exp = await one("SELECT count(*)::int n FROM expenses WHERE status='pending'", []);
      if (exp) items.push({ key: "pendingExpenses", icon: "🧾", text: "مصروفات بانتظار اعتمادك", href: "/expenses", count: exp, tone: "amber" });
      const pw = await one("SELECT count(*)::int n FROM password_reset_requests WHERE handled_at IS NULL", []);
      if (pw) items.push({ key: "passwordResets", icon: "🔑", text: "طلبات كلمة سر جديدة", href: "/admin/reps", count: pw, tone: "red" });
    }
  } else {
    const late = alertCount(await staleDoctors(u.id).catch(() => []));
    if (late) items.push({ key: "late", icon: "⏰", text: late === 1 ? "طبيب تجاوز موعد زيارته وليس في خطتك" : "أطباء تجاوزوا موعد زيارتهم وليسوا في خطتك", href: "/doctors?tag=late", count: late, tone: "red" });
    const fu = await one(dueFollowupDoctorsSql("$1", TODAY), [u.id]);
    if (fu) items.push({ key: "followups", icon: "🔁", text: fu === 1 ? "طبيب لديه متابعة موعدها اليوم أو فات" : "أطباء لديهم متابعة موعدها اليوم أو فات", href: "/doctors?tag=followup", count: fu, tone: "amber" });
    const plan = await one(`SELECT count(DISTINCT pi.doctor_id)::int n FROM plan_items pi JOIN plans p ON p.id=pi.plan_id
        WHERE p.user_id=$1 AND ${countedPlan()} AND pi.planned_date=${TODAY}
          AND NOT EXISTS (SELECT 1 FROM visits v WHERE v.sales_rep_id=$1 AND v.doctor_id=pi.doctor_id AND ${isDone()} AND ${visitDay()}=${TODAY})`, [u.id]);
    if (plan) items.push({ key: "todayPlan", icon: "🗓", text: "زيارات متبقية في خطة اليوم", href: "/", count: plan, tone: "teal" });
  }
  return NextResponse.json({ items }, { headers: { "cache-control": "private, no-store" } });
}
