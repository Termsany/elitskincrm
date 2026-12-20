import type { PoolClient } from "pg";
import { query } from "@/lib/db";
import { riyadhMonth } from "@/lib/riyadh-day";

/**
 * Each product's owner rep by month (product_owner_history): a month belongs to the latest row starting on or before it.
 * A month before every row belongs to the first row (the owner known earliest); a product with no rows to its current
 * owner. A change of owner is recorded from the month it is made, so the months before it keep their owner.
 */
export type OwnerRow = { valid_from: string; rep_id: string | null };

export function ownerAt(rows: OwnerRow[], month: string, current: string | null): string | null {
  if (!rows.length) return current;
  const sorted = [...rows].sort((a, b) => a.valid_from.localeCompare(b.valid_from));
  let owner = sorted[0].rep_id;
  for (const r of sorted) if (r.valid_from.slice(0, 7) <= month) owner = r.rep_id; else break;
  return owner;
}

/** product id → its owner history rows (oldest first). */
export async function ownerHistory(productIds: string[]): Promise<Map<string, OwnerRow[]>> {
  const out = new Map<string, OwnerRow[]>();
  if (!productIds.length) return out;
  const r = await query<{ product_id: string; valid_from: string; rep_id: string | null }>(
    "SELECT product_id::text, to_char(valid_from,'YYYY-MM-DD') valid_from, rep_id::text FROM product_owner_history WHERE product_id = ANY($1::uuid[]) ORDER BY valid_from",
    [productIds]).catch(() => ({ rows: [] as Array<{ product_id: string; valid_from: string; rep_id: string | null }> }));
  for (const x of r.rows) out.set(x.product_id, [...(out.get(x.product_id) || []), { valid_from: x.valid_from, rep_id: x.rep_id }]);
  return out;
}

/** Records that `productId` belongs to `repId` from this month (Riyadh) on; a second change in the same month replaces the first. */
export async function recordOwner(c: PoolClient, productId: string, repId: string | null, actorId: string | null, month = riyadhMonth()) {
  await c.query(`INSERT INTO product_owner_history(product_id, valid_from, rep_id, set_by) VALUES($1, $2::date, $3, $4)
    ON CONFLICT (product_id, valid_from) DO UPDATE SET rep_id=EXCLUDED.rep_id, set_by=EXCLUDED.set_by, set_at=now()`, [productId, `${month}-01`, repId, actorId]);
}
