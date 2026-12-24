import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { matchLine, oppDetail, OppError, setDate, setStage, unmatchLine } from "@/lib/opportunities";

const fail = (e: unknown) => { if (e instanceof OppError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; };
const allowed = (role: string) => role === "sales_rep" || role === "admin";

/** One opportunity with its history; the owner and the sales manager also get the invoice lines that could answer it. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (!allowed(u.role)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  try { return NextResponse.json(await oppDetail(u, (await ctx.params).id, riyadhToday())); } catch (e) { return fail(e); }
}

/** PATCH {action: "stage" | "date" | "match" | "unmatch", …}. Matching is for the owner and the sales manager. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (!allowed(u.role)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const id = (await ctx.params).id, b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  try {
    if (b.action === "stage") await setStage(u, id, b);
    else if (b.action === "date") await setDate(u, id, b, riyadhToday());
    else if (b.action === "match") await matchLine(u, id, b);
    else if (b.action === "unmatch") await unmatchLine(u, id, b);
    else return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
