"use client";
import { useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { FIELD } from "@/components/ui";
import { REACTIONS, type DetailProduct, type Reaction } from "./types";
import type { PickDoctor } from "./pick-doctors";

export type SearchDoctor = { id: string; name: string; clinic_name: string | null; city: string | null };

/**
 * End of a presentation (last page, or «إنهاء العرض»): «مع أي طبيب كانت الزيارة؟».
 * The doctor already chosen comes first and selected; else the first of today's doctors. One tap completes the visit.
 */
export default function EndSheet({ products, shown, reactions, seconds, preset, doctors, search, onPick, onContinue, onExit }: {
  products: DetailProduct[]; shown: string[]; reactions: Record<string, Reaction>; seconds: number;
  preset: { id: string; name: string } | null; doctors: PickDoctor[]; search?: SearchDoctor[];
  onPick: (d: { id: string; name: string }) => void; onContinue: () => void; onExit: () => void;
}) {
  const list = useMemo(() => {
    const xs = [...doctors];
    if (preset && !xs.some(d => d.id === preset.id)) xs.unshift({ id: preset.id, name: preset.name, sub: "الطبيب المختار للعرض" });
    else if (preset) xs.sort((a, b) => Number(b.id === preset.id) - Number(a.id === preset.id));
    return xs.slice(0, 6);
  }, [doctors, preset]);
  const [sel, setSel] = useState<{ id: string; name: string } | null>(preset || list[0] || null);
  const chosen = sel || list[0] || null;
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const t = q.trim().toLowerCase(); if (!t || !search) return [];
    return search.filter(d => `${d.name} ${d.clinic_name || ""} ${d.city || ""}`.toLowerCase().includes(t)).slice(0, 6);
  }, [q, search]);
  const mins = Math.max(1, Math.round(seconds / 60));

  const row = (d: { id: string; name: string }, sub: string, mark: React.ReactNode) => {
    const on = chosen?.id === d.id;
    return <button key={d.id} type="button" onClick={() => { setSel(d); setQ(""); }} aria-pressed={on}
      className={`flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2 text-right transition ${on ? "bg-[var(--field)] ring-2 ring-[var(--accent)]" : "bg-[var(--surface-2)] hover:bg-[var(--surface-3)]"}`}>
      {mark}
      <span className="min-w-0 flex-1"><b className="block truncate text-[15px] font-semibold text-[var(--ink)]" dir="auto">{d.name}</b>
        {sub && <span className="block truncate text-[12.5px] text-[var(--muted)]" dir="auto">{sub}</span>}</span>
      {on && <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="check" size={15} /></span>}
    </button>;
  };
  const dot = (d: PickDoctor, i: number) => <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-[13px] font-semibold ${d.tag === "waiting" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : d.tag === "next" ? "bg-[var(--gold)] text-white" : "bg-[var(--surface-3)] text-[var(--muted)]"}`}>
    {d.tag === "waiting" ? <Icon name="map" size={15} /> : i + 1}</span>;

  return <div className="absolute inset-0 z-40 grid place-items-center bg-[var(--stage)]/55 p-4" onClick={onContinue}>
    <div dir="rtl" role="dialog" aria-modal="true" aria-labelledby="end-h" onClick={e => e.stopPropagation()}
      className="flex max-h-full w-full max-w-[560px] flex-col overflow-hidden rounded-[28px] bg-[var(--surface)] text-[var(--ink)] shadow-2xl">
      <div className="overflow-y-auto p-5 sm:p-6">
        <h2 id="end-h" className="text-[20px] font-semibold leading-snug">انتهى العرض — مع أي طبيب كانت الزيارة؟</h2>
        <p className="mt-1 text-[13.5px] text-[var(--muted)]">عرضت {shown.length} منتج في {mins} دقيقة. اختر الطبيب لتكمل تسجيل الزيارة بالمنتجات وتفاعل الطبيب.</p>
        <div className="mt-3 flex flex-wrap gap-1.5">{shown.map(id => {
          const p = products.find(x => x.id === id), r = REACTIONS.find(x => x[0] === reactions[id]);
          return p && <span key={id} className="rounded-xl bg-[var(--accent-soft)] px-2.5 py-1 text-[12.5px] font-semibold text-[var(--accent-text)]">{p.name}{r ? ` · ${r[1]}` : ""}</span>;
        })}</div>
        <div className="mt-4 space-y-2">
          {list.map((d, i) => row(d, d.sub, dot(d, i)))}
          {chosen && !list.some(d => d.id === chosen.id) && row(chosen, "من البحث", <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--surface-3)] text-[var(--muted)]"><Icon name="doctors" size={15} /></span>)}
          {!list.length && !chosen && <div className="rounded-2xl bg-[var(--surface-2)] px-3 py-3 text-[13.5px] text-[var(--muted)]">لا يوجد أطباء في خطة اليوم — ابحث عن الطبيب.</div>}
        </div>
        {search && <div className="relative mt-3">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث عن طبيب آخر…" aria-label="ابحث عن طبيب آخر" className={`${FIELD} !min-h-12`} />
          {found.length > 0 && <div className="mt-1.5 space-y-1">{found.map(d => <button key={d.id} type="button" onClick={() => { setSel({ id: d.id, name: d.name }); setQ(""); }}
            className="flex min-h-12 w-full items-center gap-2 rounded-xl px-3 text-right hover:bg-[var(--surface-2)]">
            <span className="min-w-0 flex-1"><b className="block truncate text-[14.5px] font-medium" dir="auto">{d.name}</b><span className="block truncate text-[12px] text-[var(--muted)]" dir="auto">{[d.clinic_name, d.city].filter(Boolean).join(" · ")}</span></span>
          </button>)}</div>}
        </div>}
      </div>
      <div className="grid shrink-0 grid-cols-[1.6fr_1fr] gap-2 px-5 pb-3 sm:px-6">
        <button type="button" disabled={!chosen} onClick={() => chosen && onPick(chosen)} className="es-btn-accent min-h-14 !text-[16px] disabled:opacity-50">
          {chosen ? `أكمل زيارة ${chosen.name}` : "اختر الطبيب"}</button>
        <button type="button" onClick={onContinue} className="es-btn-soft min-h-14">متابعة العرض</button>
      </div>
      <button type="button" onClick={onExit} className="mx-auto mb-4 min-h-10 px-3 text-[13px] font-medium text-[var(--muted)] hover:text-[var(--ink)]">إنهاء دون تسجيل زيارة</button>
    </div>
  </div>;
}
