import { NextResponse } from "next/server";
import { requireOwner, requireUser } from "@/lib/guard";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/riyadh-day";
import { PARTS, repScores, saveWeights, weightHistory, type Weights } from "@/lib/rep-score";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;

/** Monthly rep scores. Admin: everyone; a rep: only their own row. */
export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const today = riyadhToday(), m = new URL(req.url).searchParams.get("month") || "";
  const month = MONTH.test(m) && m <= today.slice(0, 7) ? m : today.slice(0, 7);
  // the owner's weights editor also reads every change made to them
  if (u.role === "admin" && !u.manager && new URL(req.url).searchParams.get("history") === "1")
    return NextResponse.json({ ...(await repScores(today.slice(0, 7), today)), history: await weightHistory(), applies_from: today.slice(0, 7) });
  if (u.role === "admin") return NextResponse.json(await repScores(month, today));
  if (u.role !== "sales_rep") return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return NextResponse.json(await repScores(month, today, u.id));
}

/**
 * The owner sets the score weights (0–100 each, at least one above 0); the sales manager can't. The new weights apply
 * from this month on: every change is kept as a dated version, and the months before it keep their score.
 */
export async function PUT(req: Request) {
  const { user: u, denied } = await requireOwner();
  if (denied) return denied;
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  const w = PARTS.map(k => Math.round(Number(b?.[k])));
  if (w.some(x => !Number.isFinite(x) || x < 0 || x > 100) || !w.some(x => x > 0)) return NextResponse.json({ error: "يجب أن تكون الأوزان بين 0 و100" }, { status: 400 });
  const from = await saveWeights(Object.fromEntries(PARTS.map((k, i) => [k, w[i]])) as Weights, u.id);
  return NextResponse.json({ ok: true, from, history: await weightHistory() });
}
