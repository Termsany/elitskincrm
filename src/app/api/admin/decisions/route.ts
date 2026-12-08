import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { inboxFor } from "@/lib/admin-dashboard";

export const dynamic = "force-dynamic";
/** The decisions queue (/work): every pending group this viewer may decide; the sales manager never gets the owner's groups. */
export async function GET() {
  const { user, denied } = await requireAdmin();
  if (denied) return denied;
  return NextResponse.json({ groups: await inboxFor(!!user.manager) }, { headers: { "cache-control": "private, no-store" } });
}
