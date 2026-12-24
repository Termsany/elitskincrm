import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { query } from "@/lib/db";
import { UUID_RE } from "@/lib/product-studio";
import { scopeIds, scopeSql } from "@/lib/product-scope";
import { htmlServeHeaders, withSandboxShim } from "@/lib/product-html";

// Brochure file for presenting. Admins may also preview inactive brochures/products.
export async function GET(req: Request, { params }: { params: Promise<{ bid: string }> }) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const { bid } = await params;
  if (!UUID_RE.test(bid)) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  const admin = u.role === "admin";
  const r = await query<{ data: Buffer; mime: string; file_name: string; updated_at: string }>(
    `SELECT b.data, b.mime, b.file_name, b.updated_at FROM product_brochures b JOIN products p ON p.id=b.product_id
     WHERE b.id=$1 ${admin ? "" : "AND b.active AND p.active"} AND ${scopeSql("p.id", 2)}`, [bid, scopeIds(u)]);
  const b = r.rows[0];
  if (!b) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  if (b.mime === "text/html") {
    // Interactive HTML brochure: isolated sandbox (see htmlServeHeaders). ?download=1 → original file.
    const download = new URL(req.url).searchParams.get("download") === "1";
    const body = download ? b.data : withSandboxShim(b.data);
    return new NextResponse(new Uint8Array(body), {
      headers: { ...htmlServeHeaders(b.file_name, download), "cache-control": "private, max-age=600", etag: `"h${new Date(b.updated_at).getTime()}"` },
    });
  }
  return new NextResponse(b.data as unknown as BodyInit, {
    headers: {
      "content-type": b.mime, "content-length": String(b.data.length),
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(b.file_name)}`,
      "cache-control": "private, max-age=600", "x-content-type-options": "nosniff",
      etag: `"${new Date(b.updated_at).getTime()}"`,
    },
  });
}
