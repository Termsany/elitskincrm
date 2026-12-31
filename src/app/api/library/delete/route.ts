import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { deleteItems } from "@/lib/library-trash";

export async function POST(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const b = await req.json().catch(() => null) as { items?: Array<{ src?: string; id?: string }> } | null;
  const items = (Array.isArray(b?.items) ? b.items : []).map(x => ({ src: String(x.src || ""), id: String(x.id || "") })).filter(x => x.src && x.id);
  if (!items.length) return NextResponse.json({ error: "اختر ملفًا" }, { status: 400 });
  const r = await deleteItems(u, items);
  return NextResponse.json(r, { status: r.deleted.length ? 200 : 403 });
}
