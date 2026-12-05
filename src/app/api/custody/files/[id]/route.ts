import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { requireUser } from "@/lib/guard";
import { query } from "@/lib/db";
import { badId, validIds } from "@/lib/ids";

/** The receipt attached to a custody movement: its rep or the owner. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const { id } = await params;
  const f = (await query("SELECT rep_id::text rep_id, file_name, file_path, mime_type FROM custody_moves WHERE id=$1 AND file_path IS NOT NULL", [id])).rows[0];
  if (!f) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  const owner = user.role === "admin" && !user.manager;
  if (!owner && !(user.role === "sales_rep" && f.rep_id === user.id)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  try {
    const bytes = await readFile(String(f.file_path));
    return new NextResponse(new Uint8Array(bytes), { headers: { "content-type": String(f.mime_type), "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(String(f.file_name))}`, "x-content-type-options": "nosniff", "cache-control": "private, max-age=300" } });
  } catch { return NextResponse.json({ error: "الملف غير متاح على الخادم" }, { status: 410 }); }
}
