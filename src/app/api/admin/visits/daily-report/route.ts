import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { cronAuthorized } from "@/lib/cron-auth";
import { DAY_RE, riyadhToday } from "@/lib/visit-intel";
import { runDailyReports } from "@/lib/visit-daily-report";

/**
 * The daily rep reports: a PDF per active rep into the library («التقارير اليومية») and one notice to the owner.
 * GET: the reminder worker at 23:45 Riyadh (CRON_SECRET only), for today or `?day=`. POST: the owner, now («إنشاء الآن»).
 * Running again for the same day replaces each rep's file and refreshes the notice (see lib/visit-daily-report).
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return run(new URL(req.url).searchParams.get("day"));
}

export async function POST(req: Request) {
  const { denied } = await requireOwner();
  if (denied) return denied;
  return run(new URL(req.url).searchParams.get("day"));
}

async function run(dayParam: string | null) {
  const today = riyadhToday();
  const day = dayParam && DAY_RE.test(dayParam) ? dayParam : today;
  if (day > today) return NextResponse.json({ error: "لا يمكن إنشاء تقرير ليوم لم يأتِ بعد" }, { status: 400 });
  try {
    const r = await runDailyReports(day);
    return NextResponse.json({ ok: true, day: r.day, files: r.files.map(f => ({ id: f.id, rep: f.repName, visits: f.visits, created: f.created })), skipped: r.skipped.map(s => ({ rep: s.name, reason: s.reason })), notified: r.notified });
  } catch (e) {
    console.error("daily visit reports", e);
    return NextResponse.json({ error: "تعذّر إنشاء التقارير اليومية" }, { status: 500 });
  }
}
