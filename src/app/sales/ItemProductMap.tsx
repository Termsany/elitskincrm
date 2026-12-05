"use client";
import { sar } from "@/lib/fmt";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { FIELD_SM, Pill, TD, TH } from "@/components/office/kit";

type Item = { item: string; value: number; lines: number; product_id: string | null; mapped: boolean; reps: string | null };
type P = { id: string; name: string; reps: string | null };
type R = { id: string; name: string; assigned_product_id: string | null; products: string[] };

/** Which CRM product (and so which reps) each Daftra item counts for. */
export default function ItemProductMap({ year, onChange }: { year: number; onChange?: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<{ items: Item[]; products: P[]; reps: R[]; unassigned: number } | null>(null);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState(true);
  const load = useCallback(() => fetch(`/api/admin/sales/items?year=${year}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setD(j)).catch(() => {}), [year]);
  useEffect(() => { void load(); }, [load]);
  async function set(it: Item, product_id: string) {
    const r = await fetch("/api/admin/sales/items", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ item: it.item, product_id: product_id || null }) });
    if (!r.ok) { toast("تعذر الحفظ", "error"); return; }
    const p = d?.products.find(x => x.id === product_id);
    toast(p ? `«${it.item}» أصبح يُحتسب على ${p.name}${p.reps ? ` (${p.reps})` : " — لا يوجد مندوب على هذا المنتج"}` : "عاد إلى الربط التلقائي بالاسم", "success");
    await load(); onChange?.();
  }
  async function toggle(r: R, p: P, on: boolean) {
    setBusy(`${r.id}:${p.id}`);
    const res = await fetch("/api/admin/sales/items", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "rep_product", rep_id: r.id, product_id: p.id, on }) });
    const j = await res.json().catch(() => null); setBusy("");
    if (!res.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast(on ? `${r.name} أصبح مسؤولًا عن ${p.name}` : `أُزيل ${r.name} من ${p.name}`, "success"); await load(); onChange?.();
  }
  if (!d) return null;
  const has = (r: R, p: P) => r.assigned_product_id === p.id || r.products.includes(p.id);
  const none = d.items.filter(i => !i.reps);
  return <section id="item-map" className="es-card">
    <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full flex-wrap items-center gap-2 text-right">
      <span className="es-iconbtn es-iconbtn-sm"><Icon name="products" size={17} /></span><h3 className="es-card-title">المنتجات والمندوبون وأصناف دفترة</h3>
      {none.length > 0 ? <Pill tone="warn">{none.length} صنف بـ {sar(d.unassigned)} غير محتسب لأحد</Pill> : <Pill tone="ok">كل المبيعات محسوبة</Pill>}
      <span className={`ms-auto text-[var(--muted)] transition ${open ? "rotate-180" : ""}`} aria-hidden>▾</span>
    </button>
    {open && <>
      <div className="mt-4 rounded-2xl bg-[var(--surface-2)] p-3">
        <b className="text-[13.5px] font-semibold text-[var(--ink)]">١ · من المسؤول عن كل منتج؟</b>
        <p className="mb-3 mt-0.5 text-[12px] text-[var(--muted)]">اضغط على اسم المندوب لإضافته إلى المنتج أو إزالته. إذا تولّى المنتجَ أكثرُ من مندوب تُقسم مبيعاته بينهم بالتساوي.</p>
        <div className="space-y-2">{d.products.map(p => <div key={p.id} className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[var(--surface)] p-2">
          <b className="w-28 shrink-0 text-[12.5px] font-medium text-[var(--ink)]">{p.name}</b>
          {d.reps.map(r => { const on = has(r, p); return <button key={r.id} type="button" disabled={busy === `${r.id}:${p.id}`} aria-pressed={on} onClick={() => void toggle(r, p, !on)}
            className={`inline-flex h-8 items-center gap-1 rounded-full px-3 text-[12px] font-medium transition disabled:opacity-50 ${on ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--ink)]"}`}><Icon name={on ? "check" : "new-visit"} size={13} />{r.name}</button>; })}
          {!d.reps.some(r => has(r, p)) && <span className="text-[11.5px] font-medium text-[var(--warn)]">لا يوجد مندوب، ومبيعاته غير محتسبة لأحد</span>}
        </div>)}</div>
      </div>
      <b className="mt-5 block text-[13.5px] font-semibold text-[var(--ink)]">٢ · على أي منتج يُحتسب كل صنف في دفترة؟</b>
      <p className="mt-1 text-[12px] leading-5 text-[var(--muted)]">الأصناف التي يتضمن اسمها اسم منتج تُربط به تلقائيًا، وأي صنف آخر يُحتسب تحت <b className="font-medium">PETITRA</b>. يمكنك تغيير أي صنف من القائمة.</p>
      <div className="-mx-5 mt-3 overflow-x-auto px-5 sm:-mx-6 sm:px-6"><table className="w-full min-w-[620px] text-[13px] text-[var(--ink)]">
        <thead><tr className="border-b border-[var(--border)]"><th className={`${TH} text-right`}>الصنف في دفترة</th><th className={TH}>مبيعات {year}</th><th className={TH}>المنتج</th><th className={`${TH} text-right`}>يُحتسب لـ</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{d.items.map(it => <tr key={it.item}>
          <td className={`${TD} max-w-72 truncate font-medium`} dir="auto" title={it.item}>{it.item}</td>
          <td className={`${TD} text-center tabular-nums`}>{sar(it.value)}</td>
          <td className={`${TD} text-center`}><select value={it.mapped ? it.product_id || "" : ""} onChange={e => void set(it, e.target.value)} aria-label={`منتج ${it.item}`} className={`${FIELD_SM} max-w-48 ${it.product_id ? "" : "!text-[var(--warn)]"}`}>
            <option value="">{it.product_id && !it.mapped ? `تلقائي (${d.products.find(p => p.id === it.product_id)?.name || "—"})` : "اختر المنتج"}</option>{d.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            </td>
          <td className={`${TD} text-[12px]`}>{it.reps || <span className="font-medium text-[var(--warn)]">{it.product_id ? "لا يوجد مندوب على هذا المنتج" : "غير محتسب لأحد"}</span>}</td>
        </tr>)}</tbody></table></div>
    </>}
  </section>;
}
