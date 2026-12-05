/** Compact Daftra sales picture for the owner's home (read-only mirror; nothing is written to Daftra). */
import { query } from "@/lib/db";
import { daftraConfigured, syncIfStale, syncRunning } from "@/lib/daftra";
import { riyadhToday } from "@/lib/riyadh-day";
import { companyMonthTarget } from "@/lib/targets";

const r2 = (n: number) => Math.round(n * 100) / 100;
const shift = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); };
const lastDay = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };

/** Share of an invoice still standing after refunds — the same rule as daftra_sales_v (refunded or cancelled → 0). */
const KEPT = `CASE WHEN i.payment_status = 3 OR (i.total > 0 AND i.refund >= i.total) THEN 0
  WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END`;

export async function daftraPulse() {
  if (!daftraConfigured()) return { configured: false as const };
  void syncIfStale(60); // background refresh only — the dashboard never waits on Daftra
  const today = riyadhToday(), m = today.slice(0, 7), day = Number(today.slice(8, 10));
  const pm = shift(m, -1), pmDay = `${pm}-${String(Math.min(day, Number(lastDay(pm).slice(8, 10)))).padStart(2, "0")}`;
  const from12 = `${shift(m, -11)}-01`;
  const [months, mtd, prev, top, sync, target] = await Promise.all([
    query<{ m: string; sales: number }>(`SELECT to_char(i.invoice_date, 'YYYY-MM') m, sum(i.net * (${KEPT}))::float8 sales
      FROM daftra_invoices i WHERE i.invoice_date BETWEEN $1::date AND $2::date GROUP BY 1`, [from12, today]),
    query<{ sales: number; invoices: number; clients: number }>(`SELECT COALESCE(sum(i.net * (${KEPT})), 0)::float8 sales, count(*)::int invoices,
        count(DISTINCT i.client_name)::int clients
      FROM daftra_invoices i WHERE i.invoice_date BETWEEN $1::date AND $2::date`, [`${m}-01`, today]),
    query<{ sales: number }>(`SELECT COALESCE(sum(i.net * (${KEPT})), 0)::float8 sales FROM daftra_invoices i WHERE i.invoice_date BETWEEN $1::date AND $2::date`, [`${pm}-01`, pmDay]),
    query<{ name: string; qty: number; net: number }>(`SELECT min(it.item) name, sum(it.quantity * (${KEPT}))::float8 qty, sum(it.net * (${KEPT}))::float8 net
      FROM daftra_invoice_items it JOIN daftra_invoices i ON i.id = it.invoice_id
      WHERE i.invoice_date BETWEEN $1::date AND $2::date GROUP BY COALESCE(it.product_id::text, lower(btrim(it.item))) ORDER BY 3 DESC LIMIT 5`, [`${m}-01`, today]),
    query<{ finished_at: string | null; ok: boolean | null }>("SELECT finished_at, ok FROM daftra_sync WHERE id=1"),
    // the team's month target: the sum of the reps' month targets set on /sales
    companyMonthTarget(m).catch(() => 0),
  ]);
  const byMonth = new Map(months.rows.map(x => [x.m, x.sales]));
  const M = mtd.rows[0], daysIn = Number(lastDay(m).slice(8, 10));
  // sales only: profit, costs and receivables live in «المالية»
  return {
    configured: true as const, today, month: m, day, days_in_month: daysIn,
    sync: { at: sync.rows[0]?.finished_at ?? null, ok: sync.rows[0]?.ok ?? null, running: syncRunning() },
    mtd: { sales: r2(M.sales), invoices: M.invoices, clients: M.clients },
    prev: { sales: r2(prev.rows[0].sales) },
    run_rate: day ? r2(M.sales / day * daysIn) : 0,
    series: Array.from({ length: 12 }, (_, k) => shift(m, k - 11)).map(x => ({ m: x, sales: r2(byMonth.get(x) ?? 0) })),
    top_products: top.rows.map(p => ({ name: p.name, qty: r2(p.qty), net: r2(p.net) })),
    plan: target > 0 ? { target_revenue: target } : null,
  };
}
export type DaftraPulse = Awaited<ReturnType<typeof daftraPulse>>;
