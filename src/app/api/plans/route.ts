import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { UUID_RE } from "@/lib/fmt";

/**
 * Plan history (rep: own plans; admin: everyone, or ?repId=). Plans are no longer created here: a rep's week plan is
 * built visit by visit (agenda plan-items) or filled from the due list (plans/auto).
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const vals: unknown[] = [], conds: string[] = [];
  const rep = user.role === "admin" ? sp.get("repId") : user.id;
  if (rep && UUID_RE.test(rep)) { vals.push(rep); conds.push(`p.user_id=$${vals.length}`); }
  const r = await query(`SELECT p.id, p.user_id, u.name user_name, p.period::text period, p.period_start::text period_start, p.period_end::text period_end, p.status::text status,
      COALESCE(p.admin_note,'') admin_note, p.created_at, p.approved_at, u2.name approved_by_name,
      (SELECT count(*)::int FROM plan_items pi WHERE pi.plan_id=p.id) items_count,
      (SELECT count(*)::int FROM plan_items pi WHERE pi.plan_id=p.id AND EXISTS (SELECT 1 FROM visits v WHERE v.doctor_id=pi.doctor_id AND v.sales_rep_id=p.user_id
        AND v.status::text IN ('completed','follow_up') AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date=pi.planned_date)) done_count,
      (SELECT count(*)::int FROM plan_edit_requests r WHERE r.plan_id=p.id AND r.status='pending') pending_changes
    FROM plans p JOIN users u ON u.id=p.user_id LEFT JOIN users u2 ON u2.id=p.approved_by
    ${conds.length ? `WHERE ${conds.join(" AND ")}` : ""} ORDER BY p.period_start DESC, p.created_at DESC LIMIT 200`, vals);
  return NextResponse.json({ plans: r.rows });
}
