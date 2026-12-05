"use client";
import { num } from "@/lib/fmt";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";

type VS = {
  clinics: Array<{ clinic_id: string; clinic: string; city: string | null; branches?: string | null; visits: number; doctors: number; last_visit: string | null; sales: number; invoices: number; last_invoice: string | null; flag: string }>;
  summary: { effort: number; neglected: number; neglectedSales: number; unlinked: number };
  products: Array<{ product_id: string; product: string; presented: number; clinics: number; converted: number; sales_after: number; rate: number | null }>;
  samples: Array<{ product_id: string; product: string; given: number; units: number; clinics: number; bought: number; rate: number | null }>;
};
type PV = { products: Array<{ product_id: string; product: string; n: number; summary: string; reactions: Record<string, number>; objections: Array<{ key: string; label: string; n: number }>; positives: Array<{ key: string; label: string; n: number }>; quotes: string[] }>; ai: boolean };
const dm = (d: string | null) => d ? `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}` : "—";
const FLAG: Record<string, [string, string]> = { effort: ["تُزار ولا تشتري", "bg-[color-mix(in_oklab,var(--warn)_16%,var(--surface))] text-[var(--warn)]"], neglected: ["تشتري ولم يزرها أحد", "bg-[color-mix(in_oklab,var(--danger)_14%,var(--surface))] text-[var(--danger)]"], ok: ["زيارات وبيع", "bg-[var(--accent-soft)] text-[var(--accent-text)]"], unlinked: ["غير مربوطة بدفترة", "bg-[var(--surface-2)] text-[var(--muted)]"], none: ["—", "bg-[var(--surface-2)] text-[var(--muted)]"] };
const Bar = ({ v, c }: { v: number | null; c: string }) => <div className="es-track mt-1.5"><i style={{ width: `${Math.min(100, v ?? 0)}%`, background: c }} /></div>;

/** Reports page: visits vs Daftra sales, and what doctors say about each product. */
export default function InsightPanels({ from, to, repId }: { from: string; to: string; repId: string }) {
  const toast = useToast();
  const [tab, setTab] = useState<"vs" | "voice">("vs"); const [vs, setVs] = useState<VS | null>(null); const [pv, setPv] = useState<PV | null>(null);
  const [filter, setFilter] = useState(""); const [ai, setAi] = useState<Record<string, string>>({}); const [busy, setBusy] = useState("");
  useEffect(() => { setVs(null); const q = new URLSearchParams({ from, to, ...(repId ? { repId } : {}) }); void fetch(`/api/admin/reports/visit-sales?${q}`).then(r => r.ok ? r.json() : null).then(setVs).catch(() => null); }, [from, to, repId]);
  useEffect(() => { if (tab !== "voice") return; setPv(null); void fetch(`/api/admin/reports/product-voice?from=${from}&to=${to}`).then(r => r.ok ? r.json() : null).then(setPv).catch(() => null); }, [tab, from, to]);
  async function summarize(id: string) {
    setBusy(id); const r = await fetch("/api/admin/reports/product-voice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ product_id: id, from, to }) });
    const j = await r.json().catch(() => null); setBusy(""); if (j?.summary) setAi(a => ({ ...a, [id]: j.summary })); else toast(j?.error || "تعذر", "error");
  }
  const rows = (vs?.clinics || []).filter(c => !filter || c.flag === filter);
  return <section className="es-card es-card-in !p-0 overflow-hidden">
    <div className="es-tabs m-3">{([["vs", "الزيارات والمبيعات"], ["voice", "رأي الأطباء في المنتجات"]] as const).map(([t, l]) =>
      <button key={t} type="button" onClick={() => setTab(t)} aria-pressed={tab === t} className="es-tabpill">{l}</button>)}</div>

    {tab === "vs" && (!vs ? <div className="es-shimmer m-4 h-40 rounded-2xl" /> : <div className="space-y-4 p-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{([["effort", "تُزار ولا تشتري", vs.summary.effort, "3 زيارات أو أكثر دون أي فاتورة"], ["neglected", "تشتري ولم يزرها أحد", vs.summary.neglected, `${num(vs.summary.neglectedSales)} ر.س مبيعات دون زيارات`], ["ok", "زيارات وبيع", vs.clinics.filter(c => c.flag === "ok").length, "الجهد يحقق نتيجة"], ["unlinked", "غير مربوطة بدفترة", vs.summary.unlinked, "تمت زيارتها ومشترياتها غير معروفة"]] as const).map(([f, l, n, sub]) =>
        <button key={f} type="button" onClick={() => setFilter(filter === f ? "" : f)} aria-pressed={filter === f} className={`rounded-2xl p-3 text-right transition ${filter === f ? "bg-[var(--accent-soft)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface-2)] hover:bg-[var(--surface-3)]"}`}>
          <div className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${FLAG[f][1]}`}>{l}</div><div className="es-num es-num-md mt-1">{n}</div><div className="text-[10.5px] text-[var(--muted)]">{sub}</div></button>)}</div>
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead className="text-[11.5px] text-[var(--muted)]"><tr className="border-b border-[var(--border)]"><th className="p-2 text-right font-normal">العيادة</th><th className="p-2">زيارات</th><th className="p-2">أطباء</th><th className="p-2">آخر زيارة</th><th className="p-2">مبيعات الفترة</th><th className="p-2">آخر فاتورة</th><th className="p-2">الحكم</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{rows.slice(0, 40).map(c => <tr key={c.clinic_id}><td className="max-w-[280px] p-2 font-medium text-[var(--ink)]"><span className="block truncate" dir="auto">{c.clinic}</span><span className="block truncate text-[10.5px] font-normal text-[var(--muted)]" title={c.branches || ""}>{c.branches || c.city || ""}</span></td>
          <td className="p-2 text-center">{c.visits || "—"}</td><td className="p-2 text-center">{c.doctors || "—"}</td><td className="p-2 text-center text-xs">{dm(c.last_visit)}</td>
          <td className="p-2 text-center font-medium tabular-nums">{c.sales ? num(c.sales) : "—"}</td><td className="p-2 text-center text-xs">{dm(c.last_invoice)}</td>
          <td className="p-2 text-center"><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${FLAG[c.flag][1]}`}>{FLAG[c.flag][0]}</span></td></tr>)}
          {!rows.length && <tr><td colSpan={7} className="p-6 text-center text-[var(--muted)]">لا توجد عيادات في هذه الفترة</td></tr>}</tbody></table></div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div><h3 className="es-card-title mb-2">هل تحوّل العرض إلى طلب؟ <span className="text-[11px] font-normal text-[var(--muted)]">(اشترت العيادة نفسها المنتج خلال 30 يومًا من شرحه)</span></h3>
          <ul className="space-y-2">{vs.products.map(p => <li key={p.product_id} className="rounded-2xl bg-[var(--surface-2)] p-3"><div className="flex justify-between text-xs"><b>{p.product}</b><span>{p.converted} من {p.presented} شرح · <b className="font-medium text-[var(--accent-text)]">{p.rate ?? 0}%</b>{p.sales_after ? ` · ${num(p.sales_after)} ر.س` : ""}</span></div><Bar v={p.rate} c="var(--accent-strong)" /></li>)}
            {!vs.products.length && <li className="text-center text-xs text-[var(--muted)]">لا يوجد شرح منتجات في الفترة</li>}</ul></div>
        <div><h3 className="es-card-title mb-2">هل حققت العينات طلبات؟ <span className="text-[11px] font-normal text-[var(--muted)]">(اشترت المنتج خلال 60 يومًا)</span></h3>
          <ul className="space-y-2">{vs.samples.map(s => <li key={s.product_id} className="rounded-2xl bg-[var(--surface-2)] p-3"><div className="flex justify-between text-xs"><b>{s.product}</b><span>{s.bought} من {s.given} مرة ({s.units} عينة) · <b className={(s.rate ?? 0) < 20 ? "font-medium text-[var(--danger)]" : "font-medium text-[var(--accent-text)]"}>{s.rate ?? 0}%</b></span></div><Bar v={s.rate} c={(s.rate ?? 0) < 20 ? "var(--danger)" : "var(--accent-strong)"} /></li>)}
            {!vs.samples.length && <li className="text-center text-xs text-[var(--muted)]">لا توجد عينات في الفترة</li>}</ul></div>
      </div>
    </div>)}

    {tab === "voice" && (!pv ? <div className="es-shimmer m-4 h-40 rounded-2xl" /> : <div className="grid gap-3 p-4 lg:grid-cols-2">
      {pv.products.map((p, i) => { const tot = p.n || 1; return <article key={p.product_id} style={{ animationDelay: `${i * 60}ms` }} className="es-card-in rounded-2xl bg-[var(--surface-2)] p-4">
        <div className="flex items-center justify-between gap-2"><b className="font-medium text-[var(--ink)]">{p.product}</b><span className="text-[11px] text-[var(--muted)]">{p.n} شرح</span></div>
        <div className="mt-1 text-[12px] font-medium text-[var(--ink-soft)]">{p.summary}</div>
        <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-[var(--surface)]"><i style={{ width: `${(p.reactions.interested || 0) / tot * 100}%` }} className="bg-[var(--accent-strong)]" /><i style={{ width: `${(p.reactions.neutral || 0) / tot * 100}%` }} className="bg-[var(--bar)]" /><i style={{ width: `${(p.reactions.not_interested || 0) / tot * 100}%` }} className="bg-[var(--danger)]" /></div>
        {p.objections.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{p.objections.map(o => <span key={o.key} className="rounded-full bg-[color-mix(in_oklab,var(--danger)_14%,var(--surface))] text-[var(--danger)] px-2 py-0.5 text-[11px] font-medium">{o.label} {o.n}</span>)}</div>}
        {p.positives.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{p.positives.map(o => <span key={o.key} className="rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] px-2 py-0.5 text-[11px] font-medium">{o.label} {o.n}</span>)}</div>}
        {p.quotes.length > 0 && <ul className="mt-2 space-y-1">{p.quotes.map((q, j) => <li key={j} className="rounded-xl bg-[var(--surface)] px-2 py-1 text-[11.5px] text-[var(--ink-soft)]" dir="auto">«{q}»</li>)}</ul>}
        {ai[p.product_id] ? <div className="mt-2 whitespace-pre-wrap rounded-xl bg-[var(--accent-soft)] p-2.5 text-[var(--ink)] text-[12px] leading-6">{ai[p.product_id]}</div>
          : pv.ai && <button type="button" disabled={busy === p.product_id} onClick={() => void summarize(p.product_id)} className="es-btn-soft mt-2 !h-9 gap-1.5 text-[12.5px]"><Icon name="sparkle" size={14} />{busy === p.product_id ? "جارٍ التلخيص…" : "تلخيص بالذكاء الاصطناعي"}</button>}
      </article>; })}
      {!pv.products.length && <div className="col-span-full p-6 text-center text-sm text-[var(--muted)]">لا يوجد شرح منتجات في الفترة</div>}
    </div>)}
  </section>;
}
