import { NextResponse } from "next/server";
import { sharedKeyOk } from "@/lib/shared-key";
import { addMonths, productList, unpricedTargets, yearPlans } from "@/lib/targets";
import { query } from "@/lib/db";
import { ownerAt, ownerHistory } from "@/lib/owner-history";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;

/**
 * The sales targets for «المالية», which pays the reps' commissions by them: every product's month target in money
 * (as on /sales) from `from` to `to` (YYYY-MM, at most 24 months), with its owner rep and its Daftra product.
 * Read only: the targets are typed here and nowhere else.
 *
 * Each month carries the rep who owned the product in that month (product_owner_history), by name and by his stable id
 * (`rep_id`, users.id), so a product moved to another rep or a renamed rep doesn't rewrite past months. Stopped products
 * are left out, as before, unless `include_inactive=1` (then `product_active` says which).
 */
export async function GET(req: Request) {
  if (!sharedKeyOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const sp = new URL(req.url).searchParams, from = sp.get("from") || "", to = sp.get("to") || "";
  if (!MONTH.test(from) || !MONTH.test(to) || to < from || to > addMonths(from, 23)) return NextResponse.json({ error: "from and to required (YYYY-MM, at most 24 months)" }, { status: 400 });
  const products = await productList(null, { inactive: sp.get("include_inactive") === "1" });
  const active = new Set((await query<{ id: string }>("SELECT id::text FROM products WHERE active")).rows.map(r => r.id));
  const history = await ownerHistory(products.map(p => p.id));
  const names = new Map((await query<{ id: string; name: string }>("SELECT id::text, name FROM users")).rows.map(u => [u.id, u.name]));
  const rows: Array<{ month: string; product_id: string; product_name: string; daftra_product_id: number | null; rep_name: string | null; rep_id: string | null; product_active: boolean; target: number }> = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    const plans = await yearPlans(y, products);
    for (const p of products) for (const c of plans.get(p.id)!.months) {
      if (c.month < from || c.month > to || !c.amount) continue;
      const rep = ownerAt(history.get(p.id) || [], c.month, p.rep_id);
      rows.push({ month: c.month, product_id: p.id, product_name: p.name, daftra_product_id: p.daftra_product_id,
        rep_name: rep ? names.get(rep) ?? null : null, rep_id: rep, product_active: active.has(p.id), target: Math.round(c.amount * 100) / 100 });
    }
  }
  // months typed in units with no Daftra price: no money target, listed so «المالية» can say so instead of showing nothing
  return NextResponse.json({ targets: rows, unpriced: await unpricedTargets(from, to, products) });
}
