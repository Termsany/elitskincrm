import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { actionDoctors, repDayDetail, teamBoard } from "@/lib/team-board";
import { riyadhToday } from "@/lib/riyadh-day";
import { UUID_RE } from "@/lib/fmt";

const ALL_LIMIT = 1000;

/** «متابعة الفريق»: the reps' rows; `?part=doctors` the doctors that need a move (the first of each kind; `&all=1` every one); `?repId=` one rep's day. Owner and sales manager. */
export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams, today = riyadhToday(), repId = sp.get("repId") || "";
  if (repId && !UUID_RE.test(repId)) return NextResponse.json({ error: "المندوب غير صحيح" }, { status: 400 });
  if (repId) return NextResponse.json(await repDayDetail(repId, today));
  if (sp.get("part") === "doctors") return NextResponse.json({ today, kinds: await actionDoctors(today, sp.get("all") === "1" ? ALL_LIMIT : undefined) });
  return NextResponse.json(await teamBoard(today));
}
