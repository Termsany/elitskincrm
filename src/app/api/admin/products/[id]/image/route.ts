import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { query } from "@/lib/db";
import { badId, validIds } from "@/lib/ids";
import { sniffUpload } from "@/lib/upload-sniff";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Product photo: the type comes from the file's bytes, never from the browser's MIME or the name. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const file = (await req.formData().catch(() => null))?.get("image");
  if (!(file instanceof File) || !file.size) return NextResponse.json({ error: "اختر صورة المنتج" }, { status: 400 });
  if (file.size > 4 * 1024 * 1024) return NextResponse.json({ error: "حجم الصورة يجب ألا يتجاوز 4 ميجابايت" }, { status: 400 });
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = sniffUpload(buf)?.mime;
  if (!mime || !IMAGE_TYPES.includes(mime)) return NextResponse.json({ error: "استخدم صورة JPG أو PNG أو WEBP" }, { status: 415 });
  const r = await query("UPDATE products SET image_data=$1,image_name=$2,image_mime=$3,content_updated_at=now() WHERE id=$4",
    [buf, file.name.replace(/[\\/\0\r\n]/g, "_").slice(0, 150), mime, id]);
  if (!r.rowCount) return NextResponse.json({ error: "المنتج غير موجود" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  await query("UPDATE products SET image_data=NULL,image_name=NULL,image_mime=NULL,content_updated_at=now() WHERE id=$1", [id]);
  return NextResponse.json({ ok: true });
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const p = (await query("SELECT image_data,image_mime FROM products WHERE id=$1", [id])).rows[0];
  if (!p?.image_data) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  return new NextResponse(p.image_data, { headers: { "content-type": p.image_mime || "image/png", "cache-control": "private, max-age=60", "x-content-type-options": "nosniff" } });
}
