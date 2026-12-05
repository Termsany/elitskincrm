"use client";
import { Icon } from "@/components/Icon";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import { riyadhToday } from "@/lib/fmt";
import { fdate, pct, rateTone } from "./PlanParts";
import { ClassMark, Shimmer, TONE, Track } from "@/components/ui";

type Cov = {
  month: string; end: string; freq: Record<string, number>;
  reps: Array<{ id: string; name: string; required: number; done: number; classes: Array<{ cls: string; doctors: number; required: number; done: number; behind: number }> }>;
  doctors: Array<{ id: string; name: string; clinic: string; city: string; cls: string; need: number; visits: number; byRep: Record<string, number>; behind: number }>;
};
const shiftM = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };

/**
 * Admin: «التغطية» — this month every rep owes every doctor his class's visits. Per rep and class: visits done vs. required;
 * the doctors nobody visited, and the doctors reps are behind on (fewer visits than the requirement prorated to today).
 */
export default function CoverageBoard() {
  const toast = useToast();
  const [month, setMonth] = useState("");
  const [c, setC] = useState<Cov | null>(null);
  const [list, setList] = useState<"none" | "behind">("none");
  const [freq, setFreq] = useState<Record<string, number> | null>(null);
  const load = useCallback(() => {
    fetch(`/api/plans/coverage${month ? `?month=${month}` : ""}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null)
      .then((j: Cov | null) => { if (!j) { toast("تعذر تحميل التغطية", "error"); return; } setC(j); setFreq(null); }).catch(() => toast("تعذر تحميل التغطية", "error"));
  }, [month, toast]);
  useEffect(() => { load(); }, [load]);
  const groups = useMemo(() => {
    if (!c) return [];
    const rows = c.doctors.filter(d => list === "none" ? d.visits === 0 : d.visits > 0 && d.behind > 0);
    return ["A", "B", "C"].map(k => [k, rows.filter(d => d.cls === k)] as const).filter(([, r]) => r.length);
  }, [c, list]);

  async function saveFreq() {
    const r = await fetch("/api/plans/frequencies", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ frequencies: ["A", "B", "C"].map(k => ({ classification: k, visits_per_month: freq![k] })) }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!r?.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast("حُفظت الزيارات المطلوبة", "success"); load();
  }

  if (!c) return <Shimmer h="h-28" />;
  const nowM = riyadhToday().slice(0, 7);
  const none = c.doctors.filter(d => d.visits === 0).length, behind = c.doctors.filter(d => d.visits > 0 && d.behind > 0).length;
  const repName = new Map(c.reps.map(r => [r.id, r.name]));

  return <div className="space-y-4">
    <section className="es-card es-card-in">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1"><h1 className="es-card-title">التغطية</h1><div className="es-card-sub">حتى {fdate(c.end)}</div></div>
        <div className="flex items-center gap-1.5">
          <button type="button" aria-label="الشهر السابق" onClick={() => setMonth(shiftM(c.month, -1))} className="es-iconbtn"><Icon name="chevron-right" size={18} /></button>
          <span className="min-w-[5.5rem] text-center text-[12.5px] text-[var(--ink-soft)]">{fdate(`${c.month}-15`, { month: "long", year: "numeric" })}</span>
          <button type="button" aria-label="الشهر التالي" disabled={c.month >= nowM} onClick={() => setMonth(shiftM(c.month, 1))} className="es-iconbtn disabled:opacity-30"><Icon name="chevron-left" size={18} /></button>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--ink-soft)]">
        <span>الزيارات المطلوبة شهريًا من كل مندوب:</span>
        {freq ? <>
          {["A", "B", "C"].map(k => <label key={k} className="flex items-center gap-1.5 rounded-xl bg-[var(--surface-2)] px-2 py-1">{k}
            <input type="number" min={0} max={30} value={freq[k]} onChange={e => setFreq({ ...freq, [k]: Math.max(0, Math.min(30, Math.round(Number(e.target.value) || 0))) })} className="h-8 w-12 rounded-lg bg-[var(--field)] text-center text-sm text-[var(--ink)] outline-none" /></label>)}
          <button type="button" onClick={() => void saveFreq()} className="es-btn-accent !min-h-9 !rounded-xl !px-3 !text-xs">حفظ</button>
          <button type="button" onClick={() => setFreq(null)} className="text-xs text-[var(--muted)]">إلغاء</button>
        </> : <>
          {["A", "B", "C"].map(k => <span key={k} className="rounded-xl bg-[var(--surface-2)] px-2.5 py-1 tabular-nums">{k} · {c.freq[k] ?? 0}</span>)}
          <button type="button" onClick={() => setFreq({ A: c.freq.A ?? 0, B: c.freq.B ?? 0, C: c.freq.C ?? 0 })} className="text-xs font-medium text-[var(--accent-text)]">تعديل</button>
        </>}
      </div>
    </section>

    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{c.reps.map((r, i) => { const p = pct(r.done, r.required);
      return <section key={r.id} className="es-card es-card-in" style={{ animationDelay: `${40 + i * 30}ms` }}>
        <div className="mb-3 flex items-center gap-2"><Link href={`/plans?repId=${r.id}`} className="es-card-title min-w-0 flex-1 truncate hover:underline" dir="auto">{r.name}</Link>
          <span className={`rounded-full px-2.5 py-1 text-[12px] font-semibold tabular-nums ${rateTone(p)}`}>{p ?? 0}%</span></div>
        <div className="space-y-3">{r.classes.map(k => <div key={k.cls}>
          <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12.5px]">
            <span className="text-[var(--ink-soft)]">فئة {k.cls} <span className="text-[var(--muted)]">· {k.doctors} طبيب</span>{k.behind > 0 && <span className="text-[var(--danger)]"> · {k.behind} متأخر</span>}</span>
            <b className="font-medium tabular-nums text-[var(--ink)]">{k.done}/{k.required}</b></div>
          <Track value={k.done} max={k.required} /></div>)}</div>
      </section>; })}</div>

    <section className="es-card es-card-in" style={{ animationDelay: "120ms" }}>
      <div className="es-tabs mb-4">
        <button type="button" aria-pressed={list === "none"} onClick={() => setList("none")} className="es-tabpill !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]">لم يزرهم أحد <span className="tabular-nums text-[var(--muted)]">{none}</span></button>
        <button type="button" aria-pressed={list === "behind"} onClick={() => setList("behind")} className="es-tabpill !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]">متأخرون عن المطلوب <span className="tabular-nums text-[var(--muted)]">{behind}</span></button>
      </div>
      {groups.length ? <div className="space-y-5">{groups.map(([k, rows]) => <div key={k}>
        <div className="mb-2 flex items-center gap-2 text-[12.5px] text-[var(--muted)]"><ClassMark cls={k} size="sm" fallback="C" /><span>{rows.length} طبيب</span><span className="h-px flex-1 bg-[var(--border)]" /></div>
        <ul className="grid gap-1.5 md:grid-cols-2">{rows.map(d => <li key={d.id}>
          <Link href={`/doctors/${d.id}`} className="flex items-center gap-2.5 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 transition hover:bg-[var(--surface-3)]">
            <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{d.name}</div>
              <div className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[d.clinic, d.city].filter(Boolean).join(" · ")}</div>
              {list === "behind" && <div className="mt-1 flex flex-wrap gap-1">{Object.entries(d.byRep).map(([id, n]) => <span key={id} className={`rounded-full px-2 py-0.5 text-[11px] tabular-nums ${n >= d.need ? TONE.ok : n ? TONE.warn : TONE.bad}`} dir="auto">{repName.get(id) || ""} {n}/{d.need}</span>)}</div>}
            </div>
            {list === "behind" && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE.bad}`}>{d.behind} متأخر</span>}
          </Link></li>)}</ul>
      </div>)}</div> : <p className="py-6 text-center text-sm text-[var(--muted)]">{list === "none" ? "زار الفريق كل الأطباء هذا الشهر" : "لا يوجد متأخرون حتى اليوم"}</p>}
    </section>
  </div>;
}
