import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { visitDetail } from "@/lib/visit-intel";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const d = await visitDetail((await params).id);
  return d ? NextResponse.json(d) : NextResponse.json({ error: "غير موجود" }, { status: 404 });
}
