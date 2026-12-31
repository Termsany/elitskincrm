import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { commitmentFor } from "@/lib/commitment";
import { isIsoDate } from "@/lib/validation";
import { UUID_RE } from "@/lib/visit-intel";
import { riyadhToday } from "@/lib/riyadh-day";
import { addDays, weekStartOf } from "@/lib/plan-week-core";

const MAX_DAYS = 92;
/** «الالتزام بالخطة» per rep for [from, to] (default: this week); `repId` narrows it and adds the items behind each figure. */
export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams, today = riyadhToday();
  const from = sp.get("from") || weekStartOf(today), to = sp.get("to") || addDays(weekStartOf(today), 6), repId = sp.get("repId") || "";
  if (!isIsoDate(from) || !isIsoDate(to) || from > to || addDays(from, MAX_DAYS) < to) return NextResponse.json({ error: "الفترة غير صحيحة (حتى 3 أشهر)" }, { status: 400 });
  if (repId && !UUID_RE.test(repId)) return NextResponse.json({ error: "المندوب غير صحيح" }, { status: 400 });
  return NextResponse.json(await commitmentFor(from, to, { repIds: repId ? [repId] : undefined, today, detail: !!repId }));
}
