"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Empty, Note, Pill, Shimmer } from "@/components/ui";
import { Bar, type Both, money, NO_PRICE, Pair, type Period, PeriodSwitch, periodQuery, Spark, toneOf, units } from "./sales-ui";

type P = {
  id: string; name: string; color: string; rep_id: string | null; rep_name: string | null; rep_active: boolean; price: number | null; daftra_name: string | null;
  target: Both; sales: Both; target_to_date: Both; shortfall: number; pct: number | null; trend: number[];
};

/** «الأصناف»: per product — its rep, Daftra price, target and sales in units and money, shortfall to date and the last 6 months. */
export default function ProductsTab({ today }: { today: string }) {
  const [period, setPeriod] = useState<Period>({ kind: "month", month: today.slice(0, 7) });
  const [d, setD] = useState<{ products: P[]; months: string[] } | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const r = await api<{ products: P[]; months: string[] }>(`/api/sales?view=products&${periodQuery(period)}`);
    if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error);
  }, [period]);
  useEffect(() => { void load(); }, [load]);
  return <div className="space-y-3">
    <div className="es-card flex justify-end !p-3"><PeriodSwitch p={period} set={setPeriod} today={today} /></div>
    {err && <Note tone="bad">{err}</Note>}
    {!d ? <Shimmer n={3} h="h-20" /> : !d.products.length ? <Empty icon="products" title="لا توجد منتجات نشطة" /> : <>
      {/* phone: cards */}
      <div className="space-y-2 lg:hidden">{d.products.map(p => <section key={p.id} className="es-card !p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0"><div className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} /><b className="truncate text-[14px] font-semibold text-[var(--ink)]" dir="auto">{p.name}</b></div>
            <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">{p.rep_name ? <>{p.rep_name}{!p.rep_active && " (متوقف)"}</> : <span className="text-[var(--warn)]">بلا مندوب</span>} · {p.price ? money(p.price) : <span className="text-[var(--warn)]">{NO_PRICE}</span>}</div></div>
          <Spark data={p.trend} />
        </div>
        <div className="mt-2.5 grid grid-cols-3 gap-2 text-[12.5px]">
          <div><div className="text-[10.5px] text-[var(--muted)]">الهدف</div><Pair v={p.target} /></div>
          <div><div className="text-[10.5px] text-[var(--muted)]">المبيعات</div><Pair v={p.sales} tone={toneOf(p.pct)} /></div>
          <div><div className="text-[10.5px] text-[var(--muted)]">النقص حتى اليوم</div><b className={`font-semibold tabular-nums ${p.shortfall > 0 ? "text-[var(--danger)]" : "text-[var(--accent-text)]"}`}>{money(p.shortfall)}</b><div className="text-[11px] text-[var(--muted)]">{p.pct === null ? "—" : `${p.pct}%`}</div></div>
        </div>
        <div className="mt-2"><Bar pct={p.pct} /></div>
      </section>)}</div>
      {/* desktop: table */}
      <section className="es-card hidden !p-4 lg:block"><table className="w-full text-[13px]">
        <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]">{["المنتج", "المندوب", "سعر دفترة", "الهدف", "المبيعات", "النقص حتى اليوم", "الإنجاز", "آخر 6 أشهر"].map(h => <th key={h} className="px-2 py-2 text-right font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{d.products.map(p => <tr key={p.id}>
          <td className="px-2 py-2.5"><span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} /><b className="font-medium text-[var(--ink)]" dir="auto">{p.name}</b></span></td>
          <td className="px-2 py-2.5">{p.rep_name ? <>{p.rep_name}{!p.rep_active && <Pill tone="warn" className="ms-1">متوقف</Pill>}</> : <Pill tone="warn">بلا مندوب</Pill>}</td>
          <td className="px-2 py-2.5 tabular-nums">{p.price ? money(p.price) : <Pill tone="warn">{NO_PRICE}</Pill>}</td>
          <td className="px-2 py-2.5"><Pair v={p.target} /></td>
          <td className="px-2 py-2.5"><Pair v={p.sales} tone={toneOf(p.pct)} /></td>
          <td className="px-2 py-2.5"><b className={`font-semibold tabular-nums ${p.shortfall > 0 ? "text-[var(--danger)]" : "text-[var(--accent-text)]"}`}>{money(p.shortfall)}</b><div className="text-[11px] text-[var(--muted)]">{p.price && p.shortfall > 0 ? units(p.shortfall / p.price) : ""}</div></td>
          <td className="w-32 px-2 py-2.5"><div className="mb-1 tabular-nums">{p.pct === null ? "—" : `${p.pct}%`}</div><Bar pct={p.pct} /></td>
          <td className="px-2 py-2.5"><Spark data={p.trend} /></td>
        </tr>)}</tbody>
      </table></section>
    </>}
  </div>;
}
