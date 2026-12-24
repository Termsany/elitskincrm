import { query } from "@/lib/db";
import { scopeIds, type ScopeUser } from "@/lib/product-scope";
import { stateRank, stockState, type StockState } from "@/lib/stock-core";

/**
 * «المخزون» against PostgreSQL: Daftra's balance per item (read by the sync, never written) beside the units invoiced
 * in the last 30 and 90 days. A Daftra item belongs to the product most of its invoice lines count as; an item never
 * sold has no product yet. A rep sees the items of his own products only. No cost or value is returned.
 */
export * from "@/lib/stock-core";
export type StockRow = { id: string; name: string; code: string; product_id: string | null; product: string | null; balance: number | null; low: number | null;
  sold30: number; sold90: number; state: StockState; cover: number | null };

export async function stock(user: ScopeUser, today: string) {
  const ids = scopeIds(user);
  const r = await query<Omit<StockRow, "state" | "cover">>(`
    WITH sold AS (
      SELECT it.product_id dp, v.product_id, sum(v.quantity) FILTER (WHERE v.invoice_date > $1::date - 30) q30, sum(v.quantity) FILTER (WHERE v.invoice_date > $1::date - 90) q90, sum(v.quantity) q
      FROM daftra_sales_v v JOIN daftra_invoice_items it ON it.invoice_id = v.invoice_id AND it.line = split_part(v.id, '-', 2)::int
      WHERE it.product_id IS NOT NULL AND v.invoice_date <= $1::date GROUP BY it.product_id, v.product_id),
    own AS (SELECT DISTINCT ON (dp) dp, product_id FROM sold WHERE product_id IS NOT NULL ORDER BY dp, q DESC),
    tot AS (SELECT dp, COALESCE(sum(q30), 0) q30, COALESCE(sum(q90), 0) q90 FROM sold GROUP BY dp)
    SELECT dp.id::text id, dp.name, dp.code, own.product_id::text product_id, p.name product, dp.stock_balance::float8 balance, dp.low_stock::float8 low,
      COALESCE(tot.q30, 0)::float8 sold30, COALESCE(tot.q90, 0)::float8 sold90
    FROM daftra_products dp LEFT JOIN own ON own.dp = dp.id LEFT JOIN tot ON tot.dp = dp.id LEFT JOIN products p ON p.id = own.product_id
    WHERE dp.active AND COALESCE(dp.track_stock, true) AND ($2::uuid[] IS NULL OR own.product_id = ANY($2::uuid[]))`, [today, ids]);
  const rows: StockRow[] = r.rows.map(x => ({ ...x, sold30: Math.round(x.sold30 * 100) / 100, sold90: Math.round(x.sold90 * 100) / 100, ...stockState(x) }))
    .sort((a, b) => stateRank(a.state) - stateRank(b.state) || (a.cover ?? 1e9) - (b.cover ?? 1e9) || b.sold90 - a.sold90 || a.name.localeCompare(b.name, "ar"));
  const at = (await query<{ at: string | null }>("SELECT max(synced_at) at FROM daftra_products")).rows[0]?.at ?? null;
  const count = (s: StockState) => rows.filter(x => x.state === s).length;
  return { today, at, rows, counts: { out: count("out"), low: count("low"), ok: count("ok"), idle: count("idle"), unknown: count("unknown") }, known: rows.some(x => x.balance !== null) };
}
