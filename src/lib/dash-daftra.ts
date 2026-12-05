/** Compact Daftra sales picture for the owner's home (read-only mirror; nothing is written to Daftra). */
import { query } from "@/lib/db";
import { daftraConfigured, syncIfStale, syncRunning } from "@/lib/daftra";
import { computeFinance, loadInput, riyadhToday } from "@/lib/finance";
import { companyMonthTarget } from "@/lib/targets";

const r2 = (n: number) => Math.round(n * 100) / 100;
const shift = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); };
const lastDay = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };

export async function daftraPulse() {
  if (!daftraConfigured()) return { configured: false as const };
  void syncIfStale(60); // background refresh only — the dashboard never waits on Daftra
  const today = riyadhToday(), m = today.slice(0, 7), day = Number(today.slice(8, 10));
  const pm = shift(m, -1), pmDay = `${pm}-${String(Math.min(day, Number(lastDay(pm).slice(8, 10)))).padStart(2, "0")}`;
  const [inp, sync, plan] = await Promise.all([loadInput(today), query("SELECT finished_at, ok FROM daftra_sync WHERE id=1"), companyMonthTarget(m).catch(() => 0)]);
  const Y = computeFinance(inp, `${shift(m, -11)}-01`, today);
  const M = computeFinance(inp, `${m}-01`, today);
  const P = computeFinance(inp, `${pm}-01`, pmDay);
  // the team's month target comes from the targets set on /sales (not the finance month plan)
  const pl = plan > 0 ? { target_revenue: plan } : null;
  const daysIn = Number(lastDay(m).slice(8, 10));
  // sales only: profit, costs and receivables live in «المالية»
  return {
    configured: true as const, today, month: m, day, days_in_month: daysIn,
    sync: { at: sync.rows[0]?.finished_at ?? null, ok: sync.rows[0]?.ok ?? null, running: syncRunning() },
    mtd: { sales: M.kpi.sales, invoices: M.kpi.invoices, clients: M.kpi.clients },
    prev: { sales: P.kpi.sales },
    run_rate: day ? r2(M.kpi.sales / day * daysIn) : 0,
    series: Y.monthly.map(x => ({ m: String(x.m), sales: Number(x.sales) })),
    top_products: M.salesByProduct.slice(0, 5).map(p => ({ name: p.name, qty: p.qty, net: p.net })),
    plan: pl && { target_revenue: pl.target_revenue },
  };
}
export type DaftraPulse = Awaited<ReturnType<typeof daftraPulse>>;
