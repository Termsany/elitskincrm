import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, requireOwner } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { CompetitorError } from "@/lib/competitors";
import { profilesView, saveOurProfile, saveProfile } from "@/lib/competitor-profiles";
import { ourProfileInputSchema, profileInputSchema } from "@/lib/competitor-profiles-core";

/**
 * «الملفات»: the competitor profiles with the live field data, for the owner and the sales manager (a rep gets 403; his
 * read-only cards are /api/competitors/battle). GET ?days=30|90|180|365.
 * POST (the owner only) {kind:"competitor", id, profile} · {kind:"ours", id, profile}.
 */
const body = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("competitor"), id: z.string().uuid(), profile: profileInputSchema }),
  z.object({ kind: z.literal("ours"), id: z.string().uuid(), profile: ourProfileInputSchema }),
]);

export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const days = Number(new URL(req.url).searchParams.get("days"));
  return NextResponse.json(await profilesView([30, 90, 180, 365].includes(days) ? days : 90, riyadhToday()));
}

export async function POST(req: Request) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message || "بيانات غير صالحة" }, { status: 400 });
  try {
    if (p.data.kind === "competitor") await saveProfile(user.id, p.data.id, p.data.profile);
    else await saveOurProfile(user.id, p.data.id, p.data.profile);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof CompetitorError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
