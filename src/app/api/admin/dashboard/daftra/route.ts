import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { daftraPulse } from "@/lib/dash-daftra";

export const dynamic = "force-dynamic";
/** Daftra sales pulse for the admin dashboard (admin only, read-only). */
export async function GET() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  try { return NextResponse.json(await daftraPulse(), { headers: { "cache-control": "private, no-store" } }); }
  catch (e) { console.error("daftra pulse", e); return NextResponse.json({ error: "تعذر تحميل مبيعات دفترة" }, { status: 500 }); }
}
