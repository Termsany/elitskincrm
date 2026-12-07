import { after, NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { cronAuthorized } from "@/lib/cron-auth";
import { riyadhToday } from "@/lib/riyadh-day";
import { hitRateLimitDb } from "@/lib/rate-limit";
import { claimRun, executeRun } from "@/lib/competitor-research";

/**
 * The competitor research. GET: the reminder worker on the 3rd at 03:20 Riyadh (CRON_SECRET only), once per month; a
 * failure answers 500 so the worker retries. POST: the owner, once a day and three times a week at most; it runs after the
 * answer and its result shows in «تحديثات مقترحة».
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const today = riyadhToday();
  try {
    const id = await claimRun(today.slice(0, 7), "schedule", null);
    if (!id) return NextResponse.json({ ok: true, already: true });
    const run = await executeRun(id, today);
    return NextResponse.json({ ok: run.status !== "failed", run }, { status: run.status === "failed" ? 500 : 200 });
  } catch (e) {
    console.error("competitor research", e);
    return NextResponse.json({ error: "تعذّر تشغيل البحث عن المنافسين" }, { status: 500 });
  }
}

export async function POST() {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const rl = await hitRateLimitDb(`competitor-research:${user.id}`, 3, 7 * 24 * 60 * 60 * 1000);
  if (!rl.allowed) return NextResponse.json({ error: "بلغت حد التشغيل اليدوي هذا الأسبوع" }, { status: 429 });
  const today = riyadhToday();
  const id = await claimRun(`manual:${today}`, "owner", user.id);
  if (!id) return NextResponse.json({ error: "شُغّل البحث اليوم؛ راجع نتيجته في التحديثات المقترحة" }, { status: 409 });
  after(() => executeRun(id, today).catch(e => console.error("competitor research", e)));
  return NextResponse.json({ ok: true, id }, { status: 202 });
}
