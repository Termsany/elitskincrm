import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { buildAutoPlans } from "@/lib/auto-plan";
import { riyadhToday } from "@/lib/visit-intel";
import { ADMIN_PLAN_EDIT_ERROR, DAY_RE } from "@/lib/agenda";
import { addDays, weekday } from "@/lib/plan-week-core";

const cronOk = (req: Request) => { const s = process.env.CRON_SECRET?.trim(); if (!s) return false; const a = Buffer.from(req.headers.get("authorization") ?? ""), e = Buffer.from(`Bearer ${s}`); return a.length === e.length && timingSafeEqual(a, e); };

/** Thursday job: draft next week's plan for every rep that has none. */
export async function GET(req: Request) {
  if (!cronOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return NextResponse.json(await buildAutoPlans(riyadhToday(), { notify: true }));
}

/** Rep: fill a week of my plan from my due doctors — next week by default, or the week starting `start` (a Sunday). The admin does not build plans for reps. */
export async function POST(req: Request) {
  const u = await getCurrentUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (u.role !== "sales_rep") return NextResponse.json({ error: ADMIN_PLAN_EDIT_ERROR }, { status: 403 });
  const b = await req.json().catch(() => ({})) as { start?: unknown };
  const today = riyadhToday(), start = typeof b.start === "string" ? b.start : undefined;
  if (start !== undefined && (!DAY_RE.test(start) || weekday(start) !== 0 || addDays(start, 6) < today)) return NextResponse.json({ error: "أسبوع غير صالح" }, { status: 400 });
  const r = await buildAutoPlans(today, { repId: u.id, weekStart: start });
  return NextResponse.json(r);
}
