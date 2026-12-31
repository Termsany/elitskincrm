import { NextResponse } from "next/server";
import { activeReps } from "@/lib/reps";
import { coverageRows, frequencies } from "@/lib/rep-metrics";
import { coverageSpans, coverageTotals } from "@/lib/coverage-share";
import { riyadhToday } from "@/lib/riyadh-day";
import { sharedKeyOk } from "@/lib/shared-key";

/**
 * Doctor coverage for the summary of «المالية»: totals only (no doctor, clinic or rep), by the rule of the «التغطية» board.
 * This month to today, last month to the same day, and the last six closed months. Read only. Earlier months are counted
 * on today's active doctors and reps, as the board does for an earlier month.
 */
export async function GET(req: Request) {
  if (!sharedKeyOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const spans = coverageSpans(riyadhToday());
  const [reps, freq] = await Promise.all([activeReps(), frequencies()]);
  const ids = reps.map(r => r.id);
  const of = async (s: { month: string; end: string }) => coverageTotals(await coverageRows(ids, s.month, s.end), freq, s.month, s.end);
  const [current, previous, ...closed] = await Promise.all([spans.current, spans.previous, ...spans.closed].map(of));
  return NextResponse.json({ current, previous, closed: closed.map(c => ({ month: c.month, pct: c.pct })) });
}
