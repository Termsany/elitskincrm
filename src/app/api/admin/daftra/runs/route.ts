import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { isOwner } from "@/lib/targets";
import { syncRuns } from "@/lib/sync-runs";

/** «سجل المزامنة»: the last Daftra sync runs with what each one read and left behind. Owner only. */
export async function GET() {
  const { user: u, denied } = await requireAdmin();
  if (denied) return denied;
  if (!isOwner(u)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return NextResponse.json({ runs: await syncRuns(30) });
}
