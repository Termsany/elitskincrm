import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { createOpp, estimate, listOpps, loadProbs, OppError, oppOptions, saveProbs } from "@/lib/opportunities";

const fail = (e: unknown) => { if (e instanceof OppError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; };
const allowed = (role: string) => role === "sales_rep" || role === "admin";

/** «فرص البيع»: the caller's opportunities (a rep: his own; the owner and the sales manager: all), the form's lists and the stage chances. */
export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (!allowed(u.role)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const today = riyadhToday();
  const [opps, options, probs] = await Promise.all([listOpps(u, today, { repId: new URL(req.url).searchParams.get("repId") }), oppOptions(u), loadProbs()]);
  return NextResponse.json({ today, opps, options, probs, admin: u.role === "admin", owner: u.role === "admin" && !u.manager,
    // the open value of this month's opportunities by scenario, without the sales already made
    month: estimate(0, opps, probs, today.slice(0, 7), today) });
}

/** POST: a new opportunity. */
export async function POST(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (!allowed(u.role)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  try { return NextResponse.json({ ok: true, id: await createOpp(u, (await req.json().catch(() => null)) ?? {}, riyadhToday()) }); } catch (e) { return fail(e); }
}

/** PUT: the owner sets the chance of closing per stage (three scenarios). */
export async function PUT(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  try { return NextResponse.json({ ok: true, probs: await saveProbs(u, await req.json().catch(() => null)) }); } catch (e) { return fail(e); }
}
