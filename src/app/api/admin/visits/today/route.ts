import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { todayBoard } from "@/lib/visit-intel";

export async function GET() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  return NextResponse.json(await todayBoard(), { headers: { "cache-control": "no-store" } });
}
