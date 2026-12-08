import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireUser } from "@/lib/guard";
import { UUID_RE } from "@/lib/fmt";
import { deleteCheckin } from "@/lib/visit-checkins";

/** The rep removes a check-in made by mistake (his own, before a visit uses it). */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const { id } = await params;
  if (!UUID_RE.test(id) || !(await deleteCheckin({ query }, user.id, id))) return NextResponse.json({ error: "الحضور غير موجود أو اكتملت زيارته" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
