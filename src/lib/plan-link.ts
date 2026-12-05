import { query } from "@/lib/db";

type RepShare = { rep_id: string | null; rep_name: string; target: number; actual: number; items: Array<{ item: string; qty: number; revenue: number }> };

/**
 * Splits the month plan between reps the same way Daftra sales are credited to them
 * (each item → its CRM product → the active reps carrying that product, shared equally), with each rep's actual sales this month.
 */
async function repShares(month: string, rows: Array<{ name: string; plan_qty: number; plan_revenue: number }>, withActual = true): Promise<RepShare[]> {
  const its = rows.filter(r => r.plan_qty > 0 && r.plan_revenue > 0);
  const [split, actual] = await Promise.all([
    its.length ? query<{ rep_id: string | null; rep_name: string | null; target: number; items: RepShare["items"] }>(String.raw`
      WITH it AS (SELECT * FROM unnest($1::text[], $2::float8[], $3::float8[]) AS t(item, qty, rev)),
      pr AS (SELECT it.*, COALESCE(m.product_id, pm.product_id, (SELECT p.id FROM products p WHERE upper(p.name)='PETITRA' LIMIT 1)) product_id
        FROM it LEFT JOIN daftra_item_products m ON m.item_key = lower(btrim(it.item))
        LEFT JOIN LATERAL (SELECT p.id product_id FROM products p
          WHERE it.item ~* ('(^|[^[:alnum:]])' || regexp_replace(p.name, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '([^[:alnum:]]|$)')
          ORDER BY length(p.name) DESC LIMIT 1) pm ON true),
      rp AS (SELECT pr.item, pr.qty, pr.rev, u.id rep_id, u.name rep_name, count(u.id) OVER (PARTITION BY pr.item) n FROM pr
        LEFT JOIN users u ON u.role='sales_rep' AND u.active AND (u.assigned_product_id = pr.product_id OR EXISTS (SELECT 1 FROM rep_products x WHERE x.rep_id=u.id AND x.product_id=pr.product_id)))
      SELECT rep_id, rep_name, sum(rev / GREATEST(n,1))::float8 target,
        json_agg(json_build_object('item', item, 'qty', round((qty / GREATEST(n,1))::numeric, 1), 'revenue', round((rev / GREATEST(n,1))::numeric)) ORDER BY rev DESC) items
      FROM rp GROUP BY rep_id, rep_name ORDER BY target DESC`, [its.map(r => r.name), its.map(r => r.plan_qty), its.map(r => r.plan_revenue)]) : Promise.resolve({ rows: [] }),
    withActual ? query<{ rep_id: string; v: number }>("SELECT rep_id, COALESCE(sum(value),0)::float8 v FROM daftra_sales_v WHERE month=$1::date AND rep_id IS NOT NULL GROUP BY rep_id", [`${month}-01`]).catch(() => ({ rows: [] as Array<{ rep_id: string; v: number }> })) : Promise.resolve({ rows: [] as Array<{ rep_id: string; v: number }> }),
  ]);
  const act = new Map(actual.rows.map(r => [r.rep_id, r.v]));
  return split.rows.map(r => ({ rep_id: r.rep_id, rep_name: r.rep_name || "بدون مندوب", target: Math.round(r.target), actual: Math.round(r.rep_id ? act.get(r.rep_id) || 0 : 0), items: r.items }));
}

/** One rep's part of this month's saved plan (null when there is no plan or nothing in it is theirs). */
export async function repPlanShare(repId: string, month: string) {
  const { cleanPlan, computePlan } = await import("@/lib/plan");
  const saved = (await query<{ data: unknown }>("SELECT data FROM fin_plans WHERE month=$1", [month]).catch(() => ({ rows: [] as Array<{ data: unknown }> }))).rows[0];
  if (!saved) return null;
  const shares = await repShares(month, computePlan(cleanPlan(saved.data)).rows).catch(() => []);
  const mine = shares.find(s => s.rep_id === repId);
  return mine && mine.target > 0 ? { target: mine.target, actual: mine.actual, items: mine.items.slice(0, 6) } : null;
}

/**
 * Reps' monthly targets that come from the month plan: month → rep → amount, for the months that have a saved plan.
 * THE monthly-target rule everywhere: an admin's month override → the rep's share of the month plan → the approved annual distribution → annual ÷ 12.
 */
export async function planTargets(months: string[]): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  if (!months.length) return out;
  const { cleanPlan, computePlan } = await import("@/lib/plan");
  const saved = (await query<{ month: string; data: unknown }>("SELECT month, data FROM fin_plans WHERE month = ANY($1::text[])", [months]).catch(() => ({ rows: [] as Array<{ month: string; data: unknown }> }))).rows;
  for (const p of saved) {
    const shares = await repShares(p.month, computePlan(cleanPlan(p.data)).rows, false).catch(() => []);
    out.set(p.month, new Map(shares.filter(x => x.rep_id).map(x => [x.rep_id!, x.target])));
  }
  return out;
}
