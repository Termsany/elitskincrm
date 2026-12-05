import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { query } from "@/lib/db";
import { BROCHURE_MAX, UUID_RE, brochureMime, countPdfPages, isHtmlFile, touchProduct } from "@/lib/product-studio";
import { checkHtmlUpload } from "@/lib/product-html";

// Upload a brochure (PDF or image). Client sends the page count it read with pdf.js.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size) return NextResponse.json({ error: "اختر ملف البروشور" }, { status: 400 });
  if (file.size > BROCHURE_MAX) return NextResponse.json({ error: "حجم الملف أكبر من 19 ميجابايت" }, { status: 400 });
  const html = isHtmlFile(file);
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = html ? "text/html" : brochureMime(buf);
  if (!mime) return NextResponse.json({ error: "الصيغ المسموحة: PDF أو صورة JPG / PNG / WEBP أو ملف HTML" }, { status: 415 });
  if (html) {
    const c = checkHtmlUpload(file.name, buf, BROCHURE_MAX);
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 });
    const p = await query("SELECT 1 FROM products WHERE id=$1", [id]);
    if (!p.rowCount) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
    const title = String(form?.get("title") || c.title || c.fileName.replace(/\.html?$/i, "")).trim().slice(0, 120);
    const r = await query(`INSERT INTO product_brochures(product_id,title,file_name,mime,data,size_bytes,pages,sort_order)
      VALUES($1,$2,$3,'text/html',$4,$5,1,COALESCE((SELECT max(sort_order)+1 FROM product_brochures WHERE product_id=$1),0)) RETURNING id`,
      [id, title, c.fileName, buf, buf.length]);
    await query("UPDATE products SET content_updated_at=now() WHERE id=$1", [id]);
    return NextResponse.json({ id: r.rows[0].id, warnings: c.warnings }, { status: 201 });
  }
  const pages = mime === "application/pdf" ? await countPdfPages(buf, Number(form?.get("pages"))) : 1;
  const title = String(form?.get("title") || file.name.replace(/\.[a-z0-9]+$/i, "")).trim().slice(0, 120);
  const p = await query("SELECT 1 FROM products WHERE id=$1", [id]);
  if (!p.rowCount) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  const r = await query(`INSERT INTO product_brochures(product_id,title,file_name,mime,data,size_bytes,pages,sort_order)
    VALUES($1,$2,$3,$4,$5,$6,$7,COALESCE((SELECT max(sort_order)+1 FROM product_brochures WHERE product_id=$1),0)) RETURNING id`,
    [id, title, file.name.slice(0, 200), mime, buf, buf.length, pages]);
  await touchProduct(id);
  return NextResponse.json({ id: r.rows[0].id }, { status: 201 });
}
