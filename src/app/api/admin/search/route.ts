import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { globalSearch } from "@/lib/admin-dashboard";

export async function GET(req: Request) {
  const { user, denied } = await requireAdmin();
  if (denied) return denied;
  const q = (new URL(req.url).searchParams.get("q") || "").slice(0, 60);
  return NextResponse.json({ results: await globalSearch(q, !!user.manager) });
}
