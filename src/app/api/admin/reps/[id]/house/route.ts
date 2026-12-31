import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { UUID_RE } from "@/lib/fmt";
import { HouseError, moveToHouse, previewMove, undoMove } from "@/lib/house";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
const run = async (fn: () => Promise<unknown>) => {
  try { return NextResponse.json(await fn(), { headers: { "cache-control": "private, no-store" } }); }
  catch (e) {
    if (e instanceof HouseError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("house move failed", e);
    return NextResponse.json({ error: "تعذر التنفيذ، ولم يتغير شيء" }, { status: 500 });
  }
};

/** GET — what moving the rep's sales to eliteSkin would do (nothing is saved). Owner only. */
export async function GET(_req: Request, { params }: Ctx) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "المعرف غير صالح" }, { status: 400 });
  return run(() => previewMove(id, user.id));
}

/** POST {action:"move"|"undo"} — moves the rep's sales and products to eliteSkin and stops his account, or puts them back. Owner only. */
export async function POST(req: Request, { params }: Ctx) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "المعرف غير صالح" }, { status: 400 });
  const b = await req.json().catch(() => null) as { action?: unknown } | null;
  if (b?.action === "move") return run(() => moveToHouse(id, user.id));
  if (b?.action === "undo") return run(() => undoMove(id, user.id));
  return NextResponse.json({ error: "الإجراء غير صالح" }, { status: 400 });
}
