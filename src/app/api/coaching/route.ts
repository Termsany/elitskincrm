import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { UUID_RE } from "@/lib/fmt";
import { riyadhToday } from "@/lib/riyadh-day";
import { isIsoDate } from "@/lib/validation";
import { viewerOf } from "@/lib/coaching-core";
import { CoachingError, coachingCoverage, createRide, repCoaching, rideDays } from "@/lib/coaching";

/**
 * Field coaching rides.
 * GET ?rep=<id>: that rep's rides as the viewer may see them (a rep always gets his own shared rides, whatever he sends).
 * GET ?view=coverage: the owner and the sales manager · ?view=days&rep=: the rep's visit days to open a ride on.
 * POST {repId, day}: the owner or the sales manager opens (or reopens) his ride on that day → {id}.
 */
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const v = viewerOf(user);
  if (!v) return bad("غير مسموح", 403);
  const sp = new URL(req.url).searchParams, view = sp.get("view");
  if (view === "coverage" || view === "days") {
    if (v.kind === "rep") return bad("غير مسموح", 403);
    if (view === "coverage") return NextResponse.json({ rows: await coachingCoverage(riyadhToday()) });
    const rep = sp.get("rep") || "";
    return UUID_RE.test(rep) ? NextResponse.json({ days: await rideDays(rep, riyadhToday()) }) : bad("اختر مندوبًا");
  }
  const rep = v.kind === "rep" ? v.id : sp.get("rep") || "";
  if (!UUID_RE.test(rep)) return bad("اختر مندوبًا");
  return NextResponse.json(await repCoaching(rep, v));
}

export async function POST(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const v = viewerOf(user);
  if (!v || v.kind === "rep") return bad("غير مسموح", 403);
  const b = await req.json().catch(() => null) as { repId?: unknown; day?: unknown } | null;
  const repId = String(b?.repId || ""), day = String(b?.day || "");
  if (!UUID_RE.test(repId) || !isIsoDate(day)) return bad("اختر المندوب واليوم");
  try { return NextResponse.json({ id: await createRide(v, repId, day, riyadhToday()) }, { status: 201 }); }
  catch (e) { if (e instanceof CoachingError) return bad(e.message, e.status); throw e; }
}
