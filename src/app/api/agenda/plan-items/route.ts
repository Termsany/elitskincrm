import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { inScope, SCOPE_ERROR } from "@/lib/product-scope";
import { addPlanItem, ADMIN_PLAN_EDIT_ERROR, DAY_RE, UUID_RE } from "@/lib/agenda";

export async function POST(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role === "admin") return NextResponse.json({ error: ADMIN_PLAN_EDIT_ERROR }, { status: 403 });
  const b = await req.json().catch(() => null) as { date?: string; doctorId?: string; productId?: string; note?: string } | null;
  if (!b || !DAY_RE.test(b.date || "") || !UUID_RE.test(b.doctorId || "")) return NextResponse.json({ error: "اختر الطبيب واليوم" }, { status: 400 });
  if (b.productId && !inScope(u, [b.productId])) return NextResponse.json({ error: SCOPE_ERROR }, { status: 403 });
  const r = await addPlanItem(u, u.id, b.date!, b.doctorId!, b.productId && UUID_RE.test(b.productId) ? b.productId : null, String(b.note || "").slice(0, 300));
  const { status, ...body } = r; return NextResponse.json(body, { status });
}
