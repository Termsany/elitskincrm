import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { periodRange, UUID_RE } from "@/lib/visit-intel";
import { clinicDoctors, clinicDoctorsStart } from "@/lib/clinic-doctors";
import { clinicCoverage } from "@/lib/clinic-doctors-core";

/** The owner's and the manager's view: of the doctors in the clinics each rep visited, who was seen, explained, or left without a reason. */
export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams, rep = sp.get("repId") || "", start = await clinicDoctorsStart();
  const r = periodRange(sp.get("period") || "week", sp.get("from"), sp.get("to")), from = r.from < start ? start : r.from;
  return NextResponse.json({ from, to: r.to, start, clamped: r.from < start, ...clinicCoverage(from > r.to ? [] : await clinicDoctors(from, r.to, UUID_RE.test(rep) ? rep : undefined)) });
}
