import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, requireOwner } from "@/lib/guard";
import { CompetitorError } from "@/lib/competitors";
import { decideProposal, proposalsView } from "@/lib/competitor-profiles";

/**
 * «تحديثات مقترحة»: the research proposals waiting for a decision and the latest runs. GET: the owner and the sales manager.
 * POST (the owner only) {id, accept}: accepting applies the change to the profile (updated by research); both are audit-logged.
 */
const body = z.object({ id: z.string().uuid(), accept: z.boolean() });

export async function GET() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  return NextResponse.json(await proposalsView());
}

export async function POST(req: Request) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  try {
    return NextResponse.json(await decideProposal(user.id, p.data.id, p.data.accept));
  } catch (e) {
    if (e instanceof CompetitorError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
