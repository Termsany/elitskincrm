import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { adminDashboard } from "@/lib/admin-dashboard";

export const dynamic = "force-dynamic";
export async function GET() {
  const { user: u, denied } = await requireAdmin();
  if (denied) return denied;
  return NextResponse.json({ ...(await adminDashboard(u.name || "", { manager: !!u.manager, userId: u.id })), manager: !!u.manager }, { headers: { "cache-control": "private, no-store" } });
}
