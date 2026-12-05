import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { enrichedVisits, summarize, periodRange, UUID_RE, VISIT_CAP } from "@/lib/visit-intel";
import { planAdherence } from "@/lib/rep-metrics";

export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams;
  const { from, to } = periodRange(sp.get("period") || "week", sp.get("from"), sp.get("to"));
  const f = { from, to, repId: sp.get("repId") || "", doctorId: sp.get("doctorId") || "", q: sp.get("q") || "", cls: sp.get("cls") || "", productId: sp.get("productId") || "", reaction: sp.get("reaction") || "", planned: sp.get("planned") || "", band: sp.get("band") || "", flag: sp.get("flag") || "", status: sp.get("status") || "" };
  const visits = await enrichedVisits(f);
  const all = Object.values({ ...f, from: "", to: "", repId: "" }).some(Boolean) ? await enrichedVisits({ from, to, repId: f.repId }) : visits;
  const adherence = await planAdherence(from, to, UUID_RE.test(f.repId) ? [f.repId] : undefined);
  // `all` is the window as loaded (date and rep only): when it reaches the cap, older visits were left out
  return NextResponse.json({ from, to, visits, summary: summarize(visits), overall: summarize(all).kpi, adherence, capped: all.length >= VISIT_CAP ? VISIT_CAP : null });
}
