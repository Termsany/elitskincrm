import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { buildAutoPlans, remindMissingPlans, undoAutoPlan } from "@/lib/auto-plan";
import { riyadhToday } from "@/lib/visit-intel";
import { ADMIN_PLAN_EDIT_ERROR, DAY_RE } from "@/lib/agenda";
import { addDays, weekday } from "@/lib/plan-week-core";
import { cronAuthorized } from "@/lib/cron-auth";

/** Thursday 12:00 Riyadh (reminder worker): remind every rep with no plan for next week. The plan is his to build; nothing is filled in. */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return NextResponse.json(await remindMissingPlans(riyadhToday()));
}

/** Rep: «اقترح خطة» — fill a week of my plan from my due doctors — next week by default, or the week starting `start` (a Sunday). The admin does not build plans for reps. */
export async function POST(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role !== "sales_rep") return NextResponse.json({ error: ADMIN_PLAN_EDIT_ERROR }, { status: 403 });
  const b = await req.json().catch(() => ({})) as { start?: unknown };
  const today = riyadhToday(), start = typeof b.start === "string" ? b.start : undefined;
  if (start !== undefined && (!DAY_RE.test(start) || weekday(start) !== 0 || addDays(start, 6) < today)) return NextResponse.json({ error: "أسبوع غير صالح" }, { status: 400 });
  const r = await buildAutoPlans(today, { repId: u.id, weekStart: start });
  return NextResponse.json(r);
}

/** Rep: «تراجع عن الاقتراح» — remove the visits a suggestion added to his draft. */
export async function DELETE(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role !== "sales_rep") return NextResponse.json({ error: ADMIN_PLAN_EDIT_ERROR }, { status: 403 });
  const b = await req.json().catch(() => ({})) as { planId?: unknown; itemIds?: unknown; newPlan?: unknown };
  const uuid = /^[0-9a-f-]{36}$/i;
  const ids = Array.isArray(b.itemIds) ? b.itemIds.filter((x): x is string => typeof x === "string" && uuid.test(x)).slice(0, 200) : [];
  if (typeof b.planId !== "string" || !uuid.test(b.planId) || !ids.length) return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  const r = await undoAutoPlan(u.id, b.planId, ids, b.newPlan === true);
  return NextResponse.json(r, { status: r.ok ? 200 : 409 });
}
