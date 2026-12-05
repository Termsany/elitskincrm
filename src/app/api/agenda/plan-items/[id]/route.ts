import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { ADMIN_PLAN_EDIT_ERROR, movePlanItem, removePlanItem, DAY_RE, UUID_RE } from "@/lib/agenda";

/** Move a planned visit to another day of its week (body: { date, note }). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (u.role === "admin") return NextResponse.json({ error: ADMIN_PLAN_EDIT_ERROR }, { status: 403 });
  const { id } = await params;
  const b = await req.json().catch(() => null) as { date?: string; note?: string } | null;
  if (!UUID_RE.test(id) || !b || !DAY_RE.test(b.date || "")) return NextResponse.json({ error: "Invalid" }, { status: 400 });
  const r = await movePlanItem(u, id, b.date!, String(b.note || "").slice(0, 300));
  const { status, ...body } = r; return NextResponse.json(body, { status });
}

/** Remove a planned visit (body: { reason }). */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (u.role === "admin") return NextResponse.json({ error: ADMIN_PLAN_EDIT_ERROR }, { status: 403 });
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid" }, { status: 400 });
  const b = await req.json().catch(() => null) as { reason?: string } | null;
  const r = await removePlanItem(u, id, String(b?.reason || "").slice(0, 200));
  const { status, ...body } = r; return NextResponse.json(body, { status });
}
