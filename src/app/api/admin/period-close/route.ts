import { NextResponse } from "next/server";
import { requireAdmin, requireOwner } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { CloseError, closeList, closeMonth, closeVersion, reopenMonth } from "@/lib/period-close";
import { execReportData } from "@/lib/exec-report";

/**
 * Closing a month.
 * GET  the owner and the sales manager: the last 12 ended months with their close state and versions (sales totals only).
 *      ?month=YYYY-MM&version=N → the figures kept with that version.
 * POST the owner only: {action:"close", month} keeps the month's figures and its executive report under a new version;
 *      {action:"reopen", month, reason} reopens it (the closed version stays readable).
 */
export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams, month = sp.get("month");
  if (month) {
    const v = await closeVersion(month, Number(sp.get("version")));
    if (!v) return NextResponse.json({ error: "الإصدار غير موجود" }, { status: 404 });
    return NextResponse.json({ month, version: v.version, closed_at: v.closed_at, cutoff: v.cutoff, in_force: v.in_force, figures: v.snapshot.figures, has_report: !!v.snapshot.report });
  }
  return NextResponse.json({ months: await closeList(riyadhToday()) });
}

export async function POST(req: Request) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const b = await req.json().catch(() => null) as { action?: string; month?: string; reason?: string } | null;
  const today = riyadhToday(), month = String(b?.month ?? "");
  try {
    if (b?.action === "close") {
      // the executive report is kept with the close; if it cannot be built the month still closes, with its figures only
      const report = /^20\d\d-(0[1-9]|1[0-2])$/.test(month) && month < today.slice(0, 7) ? await execReportData(month, today).catch(e => { console.error("period close: executive report", e); return null; }) : null;
      const r = await closeMonth(user, month, { today, report });
      return NextResponse.json({ ok: true, ...r, has_report: !!report });
    }
    if (b?.action === "reopen") return NextResponse.json({ ok: true, ...(await reopenMonth(user, month, b.reason)) });
    return NextResponse.json({ error: "طلب غير معروف" }, { status: 400 });
  } catch (e) {
    if (e instanceof CloseError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("period close", e);
    return NextResponse.json({ error: "تعذّر تنفيذ الطلب" }, { status: 500 });
  }
}
