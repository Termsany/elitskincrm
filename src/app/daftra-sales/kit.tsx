"use client";
import { useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { CHART, FIELD_SM, Head, SOFT_SM, TD, TH } from "@/components/office/kit";

import { sar, num, short } from "@/lib/fmt";
export { sar, num, short };
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const mLabel = (m: string, full = false) => { const t = MONTHS[Number(m.slice(5, 7)) - 1] || m; return full ? `${t} ${m.slice(0, 4)}` : t.slice(0, 3); };
export const C = CHART;

/** Small "?" that explains a term in plain words. */
function Hint({ text }: { text: string }) {
  const [o, setO] = useState(false);
  return <span className="relative inline-flex align-middle"><button type="button" onClick={e => { e.stopPropagation(); setO(!o); }} onBlur={() => setO(false)} aria-label="شرح" className="ms-1.5 grid h-5 w-5 place-items-center rounded-full bg-[var(--surface-2)] text-[11px] font-semibold text-[var(--muted)] hover:text-[var(--ink)]">؟</button>
    {o && <span className="absolute right-0 top-7 z-40 w-64 max-w-[calc(100vw-48px)] rounded-2xl bg-[var(--ink)] p-3 text-[12px] font-normal leading-5 text-[var(--page)]">{text}</span>}</span>;
}

/** A headline number with its icon. */
export function Kpi({ label, value, sub, icon }: { label: string; value: string; sub?: React.ReactNode; icon: string }) {
  return <div className="es-card min-w-0">
    <div className="flex items-start justify-between gap-2"><span className="truncate text-[12.5px] text-[var(--muted)]">{label}</span><span className="es-iconbtn es-iconbtn-sm"><Icon name={icon} size={17} /></span></div>
    <div className="es-num es-num-fit mt-2 truncate">{value}</div>
    {sub && <div className="mt-1 truncate text-[11.5px] text-[var(--muted)]">{sub}</div>}
  </div>;
}

export function Card({ title, hint, right, children, className = "" }: { title?: string; hint?: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={`es-card min-w-0 ${className}`}>
    {(title || right) && <Head title={<>{title}{hint && <Hint text={hint} />}</>} as="h3" className="mb-4">{right}</Head>}
    {children}
  </section>;
}

export function ExcelBtn({ href, label = "Excel" }: { href: string; label?: string }) {
  return <a href={href} className={SOFT_SM}><Icon name="reports" size={15} />{label}</a>;
}

/** Horizontal share bars (top N) — clickable rows. */
export function Bars({ rows, color = C.main, onPick, valueLabel }: { rows: Array<{ label: string; value: number; sub?: string }>; color?: string; onPick?: (label: string) => void; valueLabel?: (v: number) => string }) {
  const max = Math.max(1, ...rows.map(r => Math.abs(r.value)));
  return <div className="space-y-3">{rows.map(r => <button key={r.label} type="button" disabled={!onPick} onClick={() => onPick?.(r.label)} className="block w-full text-right disabled:cursor-default">
    <div className="mb-1.5 flex justify-between gap-2 text-[13px]"><span className="min-w-0 truncate text-[var(--ink)]" dir="auto">{r.label}</span><span className="shrink-0 font-medium tabular-nums text-[var(--ink)]">{valueLabel ? valueLabel(r.value) : sar(r.value)}</span></div>
    <div className="es-track"><i className="transition-[width] duration-700" style={{ width: `${Math.abs(r.value) / max * 100}%`, background: r.value < 0 ? C.bad : color }} /></div>
    {r.sub && <div className="mt-1 truncate text-[11px] text-[var(--muted)]">{r.sub}</div>}
  </button>)}</div>;
}

/** Monthly grouped bars with hover read-out; clicking a month drills into it. */
export function MonthChart({ data, series, onPick, height = 190 }: { data: Array<Record<string, number | string>>; series: Array<{ key: string; label: string; color: string }>; onPick?: (m: string) => void; height?: number }) {
  const [h, setH] = useState<number | null>(null);
  const vals = data.flatMap(d => series.map(s => Number(d[s.key]) || 0));
  const max = Math.max(1, ...vals), min = Math.min(0, ...vals), span = max - min || 1, zero = max / span * 100;
  return <div>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div className="min-h-5 text-[12px] text-[var(--muted)]">{h !== null ? <span><b className="font-medium text-[var(--ink)]">{mLabel(String(data[h].m), true)}</b>{series.map(s => <span key={s.key}> · {s.label} <b className="font-medium tabular-nums text-[var(--ink)]">{sar(Number(data[h][s.key]))}</b></span>)}</span> : onPick ? "اختر شهرًا لعرض تفاصيله" : ""}</div>
      <div className="flex gap-3 text-[11.5px] text-[var(--muted)]">{series.map(s => <span key={s.key} className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />{s.label}</span>)}</div></div>
    <div className="relative flex items-stretch gap-1 sm:gap-2" style={{ height }}>
      <div className="pointer-events-none absolute inset-x-0 h-px bg-[var(--surface-3)]" style={{ top: `${zero}%` }} />
      {data.map((d, i) => <button type="button" key={String(d.m)} onMouseEnter={() => setH(i)} onMouseLeave={() => setH(null)} onFocus={() => setH(i)} onBlur={() => setH(null)} onClick={() => onPick?.(String(d.m))} aria-label={mLabel(String(d.m), true)} className={`relative flex min-w-0 flex-1 items-stretch justify-center gap-0.5 rounded-xl transition ${h === i ? "bg-[var(--surface-2)]" : ""}`}>
        {series.map(s => { const v = Number(d[s.key]) || 0, hgt = Math.abs(v) / span * 100; return <div key={s.key} className="relative w-full max-w-6"><div className={`absolute inset-x-0 transition-all duration-700 ${v >= 0 ? "rounded-t-lg rounded-b-sm" : "rounded-b-lg rounded-t-sm"}`} style={{ background: v < 0 ? C.bad : s.color, height: `${hgt}%`, ...(v >= 0 ? { bottom: `${100 - zero}%` } : { top: `${zero}%` }), opacity: h === null || h === i ? 1 : 0.45 }} /></div>; })}
      </button>)}
    </div>
    <div className="mt-1.5 flex gap-1 sm:gap-2">{data.map((d, i) => <span key={String(d.m)} className={`min-w-0 flex-1 truncate text-center text-[10.5px] ${h === i ? "font-medium text-[var(--ink)]" : "text-[var(--muted)]"}`}>{mLabel(String(d.m))}</span>)}</div>
  </div>;
}

/** Sortable, searchable table. */
type Column<T> = { key: string; label: string; render?: (r: T) => React.ReactNode; value?: (r: T) => number | string | null; className?: string; hint?: string };
export function Table<T extends Record<string, unknown>>({ rows, cols, search, initialSort, rowKey, empty = "لا توجد بيانات", expand, max = 200 }: { rows: T[]; cols: Array<Column<T>>; search?: (r: T) => string; initialSort?: [string, 1 | -1]; rowKey: (r: T) => string; empty?: string; expand?: (r: T) => React.ReactNode; max?: number }) {
  const [q, setQ] = useState(""); const [sort, setSort] = useState<[string, 1 | -1] | null>(initialSort || null); const [open, setOpen] = useState<string | null>(null); const [all, setAll] = useState(false);
  const list = useMemo(() => {
    let l = search && q ? rows.filter(r => search(r).toLowerCase().includes(q.toLowerCase())) : rows;
    if (sort) { const c = cols.find(x => x.key === sort[0]); const v = (r: T) => c?.value ? c.value(r) : (r[sort[0]] as number | string | null); l = [...l].sort((a, b) => { const x = v(a), y = v(b); if (x === null || x === undefined) return 1; if (y === null || y === undefined) return -1; return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "ar")) * sort[1]; }); }
    return l;
  }, [rows, q, sort, cols, search]);
  return <div>
    {search && <div className="mb-3 flex items-center gap-2"><div className="relative flex-1"><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="بحث" aria-label="بحث" className={`${FIELD_SM} w-full pr-9`} /><span className="pointer-events-none absolute right-3 top-2.5 text-[var(--muted)]"><Icon name="search" size={16} /></span></div><span className="shrink-0 text-[12px] tabular-nums text-[var(--muted)]">{list.length} سطر</span></div>}
    <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6"><table className="w-full min-w-[640px] text-[13px] text-[var(--ink)]">
      <thead><tr className="border-b border-[var(--border)]">{cols.map(c => <th key={c.key} className={`${TH} ${c.className || "text-center"}`}><button type="button" onClick={() => setSort(s => s && s[0] === c.key ? [c.key, s[1] === 1 ? -1 : 1] : [c.key, -1])} className="inline-flex items-center gap-1 hover:text-[var(--ink)]">{c.label}{c.hint && <Hint text={c.hint} />}{sort?.[0] === c.key && <span aria-hidden>{sort[1] === 1 ? "↑" : "↓"}</span>}</button></th>)}</tr></thead>
      <tbody className="divide-y divide-[var(--border)]">{(all ? list : list.slice(0, max)).map(r => { const k = rowKey(r); return [<tr key={k} onClick={expand ? () => setOpen(open === k ? null : k) : undefined} className={`${expand ? "cursor-pointer" : ""} transition hover:bg-[var(--surface-2)] ${open === k ? "bg-[var(--surface-2)]" : ""}`}>{cols.map(c => <td key={c.key} className={`${TD} tabular-nums ${c.className || "text-center"}`}>{c.render ? c.render(r) : String(r[c.key] ?? "—")}</td>)}</tr>,
        open === k && expand ? <tr key={`${k}-x`}><td colSpan={cols.length} className="bg-[var(--surface-2)] p-3">{expand(r)}</td></tr> : null]; })}
        {!list.length && <tr><td colSpan={cols.length} className="p-8 text-center text-[var(--muted)]">{empty}</td></tr>}</tbody></table></div>
    {list.length > max && !all && <button type="button" onClick={() => setAll(true)} className="es-btn-soft mt-3 w-full">عرض الكل ({list.length})</button>}
  </div>;
}
