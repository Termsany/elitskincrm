import { NextResponse } from "next/server";
import { requireOwner, requireUser } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { approveCard, checkRules, reopenCard, rulesHistory, saveRules, scorecards, ScorecardError, withoutCollectionAmounts } from "@/lib/scorecard";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;

/** «بطاقة الأداء» of a month. Owner: every rep, with the rules history. Sales manager: every rep, collection as a ratio only. A rep: his own card. */
export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const today = riyadhToday(), m = new URL(req.url).searchParams.get("month") || "";
  const month = MONTH.test(m) && m <= today.slice(0, 7) ? m : today.slice(0, 7);
  if (u.role === "admin") {
    const s = await scorecards(month, today);
    return u.manager ? NextResponse.json({ ...s, cards: s.cards.map(withoutCollectionAmounts), owner: false })
      : NextResponse.json({ ...s, owner: true, history: await rulesHistory(), applies_from: today.slice(0, 7) });
  }
  if (u.role !== "sales_rep") return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return NextResponse.json({ ...(await scorecards(month, today, u.id)), owner: false });
}

/** The owner sets the three weights (they add up to 100) and the visits expected per working day; from this month on. */
export async function PUT(req: Request) {
  const { user: u, denied } = await requireOwner();
  if (denied) return denied;
  const r = checkRules(await req.json().catch(() => null));
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json({ ok: true, from: await saveRules(r, u.id), history: await rulesHistory() });
}

/** POST {action:"approve", rep_id, month} | {action:"reopen", rep_id, month, reason} — the owner only. */
export async function POST(req: Request) {
  const { user: u, denied } = await requireOwner();
  if (denied) return denied;
  const b = await req.json().catch(() => null) as { action?: unknown; rep_id?: unknown; month?: unknown; reason?: unknown } | null;
  try {
    if (b?.action === "approve") return NextResponse.json({ ok: true, score: await approveCard(u, String(b.rep_id || ""), String(b.month || ""), riyadhToday()) });
    if (b?.action === "reopen") { await reopenCard(u, String(b.rep_id || ""), String(b.month || ""), b.reason); return NextResponse.json({ ok: true }); }
    return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  } catch (e) {
    if (e instanceof ScorecardError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
