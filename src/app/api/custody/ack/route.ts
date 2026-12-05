import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { acknowledge, CustodyError } from "@/lib/custody";

/** POST { type: "move" | "asset", id }: the rep confirms he received an item issued to him. */
export async function POST(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (user.role !== "sales_rep") return NextResponse.json({ error: "تأكيد الاستلام للمندوب" }, { status: 403 });
  const b = await req.json().catch(() => null) as { type?: unknown; id?: unknown } | null;
  if (!b || (b.type !== "move" && b.type !== "asset") || typeof b.id !== "string") return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  try { await acknowledge(user.id, b.type, b.id); return NextResponse.json({ ok: true }); }
  catch (e) {
    if (e instanceof CustodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("custody ack", e); return NextResponse.json({ error: "تعذر تأكيد الاستلام" }, { status: 500 });
  }
}
