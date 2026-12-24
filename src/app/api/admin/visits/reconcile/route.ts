import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { addDays } from "@/lib/fmt";
import { riyadhToday } from "@/lib/riyadh-day";
import { LinkError, linkVisit, reconciliation, unlinkVisit } from "@/lib/plan-links";

const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** «المطابقة»: the visits of a period against the plan items they answer. Owner and sales manager. At most 92 days. */
export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams, today = riyadhToday();
  const to = DAY.test(sp.get("to") || "") && sp.get("to")! <= today ? sp.get("to")! : today;
  let from = DAY.test(sp.get("from") || "") && sp.get("from")! <= to ? sp.get("from")! : addDays(to, -6);
  if (from < addDays(to, -91)) from = addDays(to, -91);
  return NextResponse.json(await reconciliation({ from, to, repId: sp.get("repId"), status: sp.get("status") }, today));
}

/** POST {action:"link", visitId, itemId, reason} | {action:"unlink", visitId, reason} — a reason is required and kept. */
export async function POST(req: Request) {
  const { user: u, denied } = await requireAdmin();
  if (denied) return denied;
  const b = await req.json().catch(() => null) as { action?: unknown; visitId?: unknown; itemId?: unknown; reason?: unknown } | null;
  try {
    if (b?.action === "link") await linkVisit(u, String(b.visitId || ""), String(b.itemId || ""), b.reason);
    else if (b?.action === "unlink") await unlinkVisit(u, String(b.visitId || ""), b.reason);
    else return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof LinkError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
