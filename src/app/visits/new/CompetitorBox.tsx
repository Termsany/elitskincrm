"use client";
import { useState } from "react";
import { Icon } from "@/components/Icon";
import { FIELD, Pill, TONE } from "@/components/ui";
import { competitorKey, emptyCompetitorRow, USAGE, type CompetitorRow, type Usage } from "@/lib/competitors-core";
import type { CatalogOption } from "@/lib/competitors";

const MAX = 10;

/** «منافس» in the visit form: optional and collapsed; each row is a catalog product (or a new name), the doctor's use, and optionally price, offer and note. */
export default function CompetitorBox({ catalog, rows, set, open, setOpen, error }: {
  catalog: CatalogOption[]; rows: CompetitorRow[]; set: (r: CompetitorRow[]) => void; open: boolean; setOpen: (o: boolean) => void; error: string | null;
}) {
  const named = rows.filter(r => r.productId || r.name.trim()).length;
  const patch = (i: number, p: Partial<CompetitorRow>) => set(rows.map((r, j) => j === i ? { ...r, ...p } : r));
  const toggle = () => { if (!open && !rows.length) set([emptyCompetitorRow()]); setOpen(!open); };
  return <section className="es-card es-card-in !p-0">
    <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-3 p-4 text-right">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-[var(--surface-2)] text-[var(--ink-soft)]"><Icon name="flag" size={18} /></span>
      <span className="es-card-title min-w-0 flex-1">منافس</span>
      {named > 0 && <Pill tone="warn">{named}</Pill>}
      <Icon name="chevron" size={18} className={`shrink-0 text-[var(--muted)] transition ${open ? "rotate-180" : ""}`} />
    </button>
    {open && <div className="es-fade space-y-3 px-4 pb-4">
      {rows.map((r, i) => <Row key={i} n={i + 1} row={r} catalog={catalog} patch={p => patch(i, p)} remove={() => set(rows.filter((_, j) => j !== i))} />)}
      {error && <div role="alert" className={`rounded-xl p-2 text-xs font-medium ${TONE.warn}`}>{error}</div>}
      {rows.length < MAX && <button type="button" onClick={() => set([...rows, emptyCompetitorRow()])} className="es-btn-soft min-h-11 w-full"><Icon name="new-visit" size={16} />منتج منافس آخر</button>}
    </div>}
  </section>;
}

function Row({ n, row, catalog, patch, remove }: { n: number; row: CompetitorRow; catalog: CatalogOption[]; patch: (p: Partial<CompetitorRow>) => void; remove: () => void }) {
  const [focus, setFocus] = useState(false);
  const picked = row.productId ? catalog.find(c => c.id === row.productId) : null;
  const key = competitorKey(row.name);
  const matches = key ? catalog.filter(c => competitorKey(`${c.name} ${c.company}`).includes(key)).slice(0, 5) : catalog.slice(0, 5);
  const exact = catalog.find(c => competitorKey(c.name) === key);
  return <div className="space-y-2.5 rounded-[20px] bg-[var(--surface-2)] p-3">
    <div className="flex items-center gap-2">
      {picked ? <div className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-2xl bg-[var(--surface)] px-3">
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[var(--ink)]" dir="auto">{picked.name}<span className="font-normal text-[var(--muted)]"> · {picked.company}</span></span>
        <button type="button" onClick={() => patch({ productId: "", name: "" })} aria-label="تغيير المنتج" className="text-[12px] font-medium text-[var(--accent-text)]">تغيير</button>
      </div> : <div className="relative min-w-0 flex-1">
        <input value={row.name} onChange={e => patch({ name: e.target.value })} onFocus={() => setFocus(true)} onBlur={() => window.setTimeout(() => setFocus(false), 150)}
          placeholder="المنتج المنافس" aria-label={`المنتج المنافس ${n}`} maxLength={80} className={`${FIELD} !min-h-12 !bg-[var(--surface)] !text-[15px]`} dir="auto" />
        {row.name.trim() && !exact && !focus && <Pill tone="warn" className="absolute left-2 top-1/2 -translate-y-1/2">اسم جديد</Pill>}
      </div>}
      <button type="button" onClick={remove} aria-label={`حذف المنتج المنافس ${n}`} className="es-iconbtn !h-12 !w-12 shrink-0 !bg-[var(--surface)]"><Icon name="x" size={16} /></button>
    </div>
    {!picked && focus && matches.length > 0 && <div className="flex flex-wrap gap-1.5">{matches.map(c =>
      <button key={c.id} type="button" onMouseDown={e => e.preventDefault()} onClick={() => { patch({ productId: c.id, name: c.name }); setFocus(false); }}
        className="min-h-10 rounded-full bg-[var(--surface)] px-3 text-[12.5px] font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]" dir="auto">{c.name} <span className="text-[var(--muted)]">· {c.company}</span></button>)}</div>}
    <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="استخدام الطبيب">{(Object.keys(USAGE) as Usage[]).map(u =>
      <button key={u} type="button" role="radio" aria-checked={row.usage === u} onClick={() => patch({ usage: u })}
        className={`min-h-11 rounded-xl px-1 text-[12.5px] font-medium transition ${row.usage === u ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"}`}>{USAGE[u]}</button>)}</div>
    <div className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
      <label className="relative block"><input value={row.price} onChange={e => patch({ price: e.target.value })} inputMode="decimal" placeholder="السعر" aria-label="السعر بالريال" className={`${FIELD} !bg-[var(--surface)] !pl-12`} />
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[12px] text-[var(--muted)]">ر.س</span></label>
      <input value={row.offer} onChange={e => patch({ offer: e.target.value })} maxLength={200} placeholder="العرض أو الخصم" aria-label="العرض أو الخصم" className={`${FIELD} !bg-[var(--surface)]`} dir="auto" />
    </div>
    <input value={row.note} onChange={e => patch({ note: e.target.value })} maxLength={500} placeholder="ملاحظة" aria-label="ملاحظة عن المنتج المنافس" className={`${FIELD} !bg-[var(--surface)]`} dir="auto" />
  </div>;
}
