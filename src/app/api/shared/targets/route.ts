import { NextResponse } from "next/server";
import { sharedKeyOk } from "@/lib/shared-key";
import { addMonths, productList, yearPlans } from "@/lib/targets";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;

/**
 * The sales targets for «المالية», which pays the reps' commissions by them: every product's month target in money
 * (as on /sales) from `from` to `to` (YYYY-MM, at most 24 months), with its owner rep and its Daftra product.
 * Read only: the targets are typed here and nowhere else.
 */
export async function GET(req: Request) {
  if (!sharedKeyOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const sp = new URL(req.url).searchParams, from = sp.get("from") || "", to = sp.get("to") || "";
  if (!MONTH.test(from) || !MONTH.test(to) || to < from || to > addMonths(from, 23)) return NextResponse.json({ error: "from and to required (YYYY-MM, at most 24 months)" }, { status: 400 });
  const products = await productList();
  const rows: Array<{ month: string; product_id: string; product_name: string; daftra_product_id: number | null; rep_name: string | null; target: number }> = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    const plans = await yearPlans(y, products);
    for (const p of products) for (const c of plans.get(p.id)!.months) {
      if (c.month < from || c.month > to || !c.amount) continue;
      rows.push({ month: c.month, product_id: p.id, product_name: p.name, daftra_product_id: p.daftra_product_id, rep_name: p.rep_name, target: Math.round(c.amount * 100) / 100 });
    }
  }
  return NextResponse.json({ targets: rows });
}
