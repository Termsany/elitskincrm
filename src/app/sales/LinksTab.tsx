"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, FIELD_SM, Note, Pill, Shimmer } from "@/components/ui";
import { money, NO_PRICE } from "./sales-ui";
import { ClientLinks } from "./guard";
import { BranchLinks } from "./branches";

type Product = { id: string; name: string; color: string; rep_id: string | null; rep_name: string | null; rep_active: boolean; price: number | null; daftra_product_id: number | null; daftra_name: string | null };
type Item = { item: string; value: number; lines: number; product_id: string | null; mapped: boolean; rep: string | null };
type Data = { year: number; items: Item[]; products: Product[]; reps: Array<{ id: string; name: string }>; daftra: Array<{ id: number; name: string; price: number | null; lines: number }>; unassigned: number };

/**
 * «الربط» — the one place the owner sets, per product, its one rep and its Daftra price, and which Daftra items count as
 * which product. The owner also routes Daftra customers and branches here. The sales manager sees the product table read-only.
 */
/** A heavy section loads only when the owner opens it, so the tab itself opens at once. */
function Later({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (open) return <>{children}</>;
  return <button type="button" onClick={() => setOpen(true)} className="es-card flex min-h-14 w-full items-center gap-3 text-right hover:bg-[var(--surface-2)]">
    <span className="min-w-0 flex-1"><span className="block font-semibold text-[var(--ink)]">{title}</span><span className="block text-xs text-[var(--muted)]">{hint}</span></span>
    <span className="shrink-0 text-sm font-semibold text-[var(--accent-text)]">فتح ‹</span>
  </button>;
}

export default function LinksTab({ today, owner }: { today: string; owner: boolean }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [syncing, setSyncing] = useState(false);
  const year = Number(today.slice(0, 4));
  const load = useCallback(async () => { const r = await api<Data>(`/api/admin/sales/items?year=${year}`); if (r.ok) setD(r.data); else toast(r.error, "error"); }, [year, toast]);
  useEffect(() => { void load(); }, [load]);
  async function put(body: Record<string, unknown>, ok: string) {
    const r = await api("/api/admin/sales/items", { method: "PUT", body });
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(ok, "success"); await load();
  }
  async function sync() {
    setSyncing(true);
    const r = await api("/api/admin/daftra/sync", { method: "POST" });
    setSyncing(false);
    toast(r.ok ? "تم تحديث الأصناف والأسعار والعملاء من دفترة" : r.error, r.ok ? "success" : "error");
    if (r.ok) await load();
  }
  if (!d) return <Shimmer n={3} h="h-24" />;
  const unmapped = d.items.filter(i => !i.product_id);

  return <div className="space-y-3">
    <section className="es-card !p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="text-[14px] font-semibold text-[var(--ink)]">المنتجات: المندوب والسعر</h3><p className="text-[11.5px] text-[var(--muted)]">لكل منتج مندوب واحد تُحتسب له كل مبيعاته، وسعره من صنف دفترة (قبل الضريبة).</p></div>
        {owner && <button type="button" disabled={syncing} onClick={() => void sync()} className={ACCENT_SM}><span className={syncing ? "animate-spin" : ""}><Icon name="repeat" size={15} /></span>{syncing ? "جارٍ التحديث…" : "تحديث من دفترة"}</button>}
      </div>
      <div className="divide-y divide-[var(--border)]">{d.products.map(p => <div key={p.id} className="grid gap-2 py-3 sm:grid-cols-[1fr_12rem_16rem] sm:items-center">
        <div className="min-w-0"><div className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} /><b className="truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{p.name}</b></div>
          <div className="text-[11.5px] text-[var(--muted)]">{p.price ? <>السعر {money(p.price)}{p.daftra_name ? ` · ${p.daftra_name}` : ""}</> : <span className="text-[var(--warn)]">{NO_PRICE}</span>}</div></div>
        <label className="text-[11px] text-[var(--muted)]">المندوب
          <select disabled={!owner} value={p.rep_id || ""} onChange={e => void put({ action: "owner", product_id: p.id, rep_id: e.target.value || null }, `${p.name}: ${d.reps.find(r => r.id === e.target.value)?.name || "بلا مندوب"}`)} className={`${FIELD_SM} mt-1 w-full`}>
            <option value="">— بلا مندوب —</option>
            {p.rep_id && !d.reps.some(r => r.id === p.rep_id) && <option value={p.rep_id}>{p.rep_name} (متوقف)</option>}
            {d.reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select></label>
        <label className="text-[11px] text-[var(--muted)]">صنف دفترة (السعر)
          <select disabled={!owner} value={p.daftra_product_id ?? ""} onChange={e => void put({ action: "price", product_id: p.id, daftra_product_id: e.target.value ? Number(e.target.value) : null }, `ربط سعر ${p.name}`)} className={`${FIELD_SM} mt-1 w-full`}>
            <option value="">— بلا ربط —</option>
            {d.daftra.map(x => <option key={x.id} value={x.id}>{x.name} · {x.price ? money(x.price) : "بلا سعر"}</option>)}
          </select></label>
      </div>)}</div>
    </section>

    <section className="es-card !p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="text-[14px] font-semibold text-[var(--ink)]">أصناف فواتير دفترة ← المنتج</h3>{d.unassigned > 0 && <Pill tone="warn">بلا مندوب {money(d.unassigned)}</Pill>}</div>
      {unmapped.length > 0 && <Note tone="warn" className="mb-2">{unmapped.length} صنف في فواتير {d.year} لم يُطابق أي منتج — اختر المنتج لكل واحد.</Note>}
      {!d.items.length ? <div className="text-[12px] text-[var(--muted)]">لا توجد فواتير في {d.year}</div> : <div className="divide-y divide-[var(--border)]">{d.items.map(i => <div key={i.item} className="grid gap-1.5 py-2.5 sm:grid-cols-[1fr_14rem] sm:items-center">
        <div className="min-w-0"><div className="truncate text-[13px] text-[var(--ink)]" dir="auto">{i.item}</div><div className="text-[11px] text-[var(--muted)]">{money(i.value)} · {i.lines} سطر · {i.rep || <span className="text-[var(--warn)]">بلا مندوب</span>}{i.mapped ? " · ربط يدوي" : i.product_id ? " · تلقائي بالاسم" : ""}</div></div>
        <select disabled={!owner} value={i.mapped ? i.product_id || "" : ""} onChange={e => void put({ item: i.item, product_id: e.target.value || null }, e.target.value ? "رُبط الصنف" : "عاد للربط التلقائي")} aria-label={`منتج ${i.item}`} className={`${FIELD_SM} w-full`}>
          <option value="">{i.product_id && !i.mapped ? `تلقائي: ${d.products.find(p => p.id === i.product_id)?.name || "—"}` : "— تلقائي بالاسم —"}</option>
          {d.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>)}</div>}
    </section>

    {owner && <div className="space-y-3">
      <Later title="ربط عملاء دفترة بالعيادات والمناديب" hint="لمتابعة التحصيل وملف العيادة"><ClientLinks /></Later>
      <Later title="فروع عملاء دفترة" hint="العميل الذي له أكثر من عيادة"><BranchLinks /></Later>
    </div>}
  </div>;
}
