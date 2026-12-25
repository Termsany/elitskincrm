import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { query } from "@/lib/db";
import { UUID_RE } from "@/lib/product-studio";

export async function POST(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const body = await req.json().catch(() => null) as { ids?: string[]; productId?: string } | null;
  const ids = (Array.isArray(body?.ids) ? body.ids : []).filter(id => UUID_RE.test(String(id)));
  if (!ids.length) return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  // Reorder products, or the brochures of one product when productId is given.
  if (body?.productId && UUID_RE.test(body.productId))
    await query("UPDATE product_brochures b SET sort_order=x.i, updated_at=now() FROM unnest($1::uuid[]) WITH ORDINALITY x(id,i) WHERE b.id=x.id AND b.product_id=$2", [ids, body.productId]);
  else
    await query("UPDATE products p SET sort_order=x.i FROM unnest($1::uuid[]) WITH ORDINALITY x(id,i) WHERE p.id=x.id", [ids]);
  if (body?.productId && UUID_RE.test(body.productId)) await (await import("@/lib/product-studio")).touchProduct(body.productId);
  return NextResponse.json({ ok: true });
}
