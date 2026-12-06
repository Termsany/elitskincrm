import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { cronAuthorized } from "@/lib/cron-auth";
import { riyadhToday } from "@/lib/riyadh-day";
import { prevMonth } from "@/lib/targets-core";
import { MONTH_RE, runExecReport } from "@/lib/exec-report";

/**
 * The monthly executive report into the library («التقارير التنفيذية») with one notice to the owner.
 * GET: the reminder worker on the 1st at 08:15 Riyadh (CRON_SECRET only), for last month. POST: the owner, for a closed
 * `?month=` (default last month). Running again for the same month replaces the file and refreshes the notice.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return run(null);
}

export async function POST(req: Request) {
  const { denied } = await requireOwner();
  if (denied) return denied;
  return run(new URL(req.url).searchParams.get("month"));
}

async function run(monthParam: string | null) {
  const today = riyadhToday(), month = monthParam || prevMonth(today.slice(0, 7));
  if (!MONTH_RE.test(month)) return NextResponse.json({ error: "شهر غير صحيح" }, { status: 400 });
  if (month >= today.slice(0, 7)) return NextResponse.json({ error: "يُنشأ التقرير لشهر مكتمل فقط" }, { status: 400 });
  try {
    const r = await runExecReport(month, today);
    return NextResponse.json({ ok: true, month: r.month, file: { id: r.file.id, created: r.file.created }, notified: r.notified });
  } catch (e) {
    console.error("executive report", e);
    return NextResponse.json({ error: "تعذّر إنشاء التقرير التنفيذي" }, { status: 500 });
  }
}
