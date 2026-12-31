"use client";
import { setUrlParam } from "@/lib/url-state";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { L, num, sar } from "@/lib/fmt";
import { STAGES, STAGE_AR, type Stage } from "@/lib/doctor-stage-core";
import type { teamSamples, teamStages } from "@/lib/doctor-stages";
import { STAGE_COLOR } from "@/components/ProductStages";
import { Empty, INK, Note, Shimmer, TD, TH } from "@/components/ui";
import { addMonth, mName } from "./sales-ui";

type Stages = Awaited<ReturnType<typeof teamStages>>;
type Samples = Awaited<ReturnType<typeof teamSamples>> & { days: number };
type Counts = Record<Stage, number>;

const SEG = "flex h-9 w-fit rounded-xl bg-[var(--surface-2)] p-0.5 text-[12.5px] font-medium";
const SEG_BTN = "rounded-[10px] px-3 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]";
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(L, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`;
const rateTone = (r: number | null) => r === null ? INK.mute : r >= 50 ? INK.ok : r >= 20 ? INK.warn : INK.bad;
const SCROLL = "-mx-4 overflow-x-auto px-4";

/** «الأطباء»: where doctors stand with the products and how they moved, and whether samples turned into orders. Owner and sales manager, read-only. */
export default function DoctorsTab({ today }: { today: string }) {
  const [view, setView] = useState<"stages" | "samples">("stages");
  // /sales?tab=doctors&view=samples opens the samples report itself
  useEffect(() => { if (new URLSearchParams(window.location.search).get("view") === "samples") setView("samples"); }, []);
  const pick = (v: "stages" | "samples") => { setView(v); setUrlParam("view", v === "samples" ? v : null); };
  return <div className="space-y-3">
    <div className={SEG}>
      <button type="button" aria-pressed={view === "stages"} onClick={() => pick("stages")} className={SEG_BTN}>المراحل</button>
      <button type="button" aria-pressed={view === "samples"} onClick={() => pick("samples")} className={SEG_BTN}>العينات</button>
    </div>
    {view === "stages" ? <StagesView today={today} /> : <SamplesView />}
  </div>;
}

/* ───────────────────────── stages ───────────────────────── */

function Legend() {
  return <div className="flex flex-wrap gap-x-3 gap-y-1">{STAGES.map(s => <span key={s} className="flex items-center gap-1.5 text-[11.5px] text-[var(--ink-soft)]"><i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: STAGE_COLOR[s] }} />{STAGE_AR[s]}</span>)}</div>;
}

/** One whole split by stage; hovering or focusing a part names it in the line under the bar. */
function StageBar({ c, label }: { c: Counts; label: string }) {
  const [on, setOn] = useState<Stage | null>(null);
  const total = STAGES.reduce((s, k) => s + c[k], 0);
  if (!total) return <div className="h-2.5 rounded-full bg-[var(--surface-2)]" />;
  return <div>
    <div className="flex h-2.5 gap-[2px]" role="img" aria-label={`${label}: ${STAGES.filter(s => c[s]).map(s => `${STAGE_AR[s]} ${c[s]}`).join("، ")}`}>
      {STAGES.filter(s => c[s]).map(s => <span key={s} tabIndex={0} onMouseEnter={() => setOn(s)} onMouseLeave={() => setOn(null)} onFocus={() => setOn(s)} onBlur={() => setOn(null)}
        className="h-full min-w-[4px] outline-none first:rounded-s-full last:rounded-e-full focus-visible:ring-2 focus-visible:ring-[var(--accent-strong)]"
        style={{ width: `${c[s] / total * 100}%`, background: STAGE_COLOR[s], opacity: on && on !== s ? .45 : 1 }} />)}
    </div>
    <div className="mt-1 h-4 text-[11px] text-[var(--muted)]" aria-live="polite">{on && <><b className="font-medium text-[var(--ink)]">{STAGE_AR[on]}</b> {c[on]} · {Math.round(c[on] / total * 100)}%</>}</div>
  </div>;
}

function StagesView({ today }: { today: string }) {
  const cur = today.slice(0, 7);
  const [month, setMonth] = useState(cur);
  const [d, setD] = useState<Stages | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    setD(null);
    const r = await api<Stages>(`/api/sales?view=stages&month=${month}`);
    if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error);
  }, [month]);
  useEffect(() => { void load(); }, [load]);
  const tot = d?.rows.reduce((a, r) => ({ up: a.up + r.up, down: a.down + r.down }), { up: 0, down: 0 });
  return <>
    <div className="es-card flex flex-wrap items-center justify-between gap-2 !p-3">
      <span className="text-[12px] text-[var(--muted)]">{d ? `${month === cur ? `حتى ${day(d.as_of)}` : `نهاية ${mName(month)}`} مقابل نهاية ${mName(addMonth(month, -1))}` : ""}</span>
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label="الشهر السابق" onClick={() => setMonth(addMonth(month, -1))} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--ink)]">›</button>
        <span className="min-w-[6.5rem] text-center text-[13px] font-semibold text-[var(--ink)]">{mName(month)}</span>
        <button type="button" aria-label="الشهر التالي" disabled={month >= cur} onClick={() => setMonth(addMonth(month, 1))} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--ink)] disabled:opacity-40">‹</button>
      </div>
    </div>
    {err && <Note tone="bad">{err}</Note>}
    {!d ? <Shimmer n={2} h="h-40" /> : <>
      <section className="es-card !p-4">
        <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h3 className="es-card-title me-auto">المناديب</h3>
          <span className="text-[12px] text-[var(--muted)]">تقدّم <b className={`font-semibold tabular-nums ${INK.ok}`}>{tot!.up}</b></span>
          <span className="text-[12px] text-[var(--muted)]">تراجع <b className={`font-semibold tabular-nums ${tot!.down ? INK.bad : ""}`}>{tot!.down}</b></span>
        </div>
        <div className="mb-3"><Legend /></div>
        {!d.rows.length ? <Empty icon="reps" title="لا يوجد مناديب نشطون" /> : <div className={SCROLL}><table className="w-full text-[13px] text-[var(--ink)] sm:min-w-[760px]">
          <thead><tr className="border-b border-[var(--border)]">
            <th className={`${TH} text-right`}>المندوب</th><th className={TH}>تقدّم</th><th className={TH}>تراجع</th><th className={TH}>الصافي</th>
            {STAGES.map(s => <th key={s} className={`${TH} hidden lg:table-cell`}>{STAGE_AR[s]}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-[var(--border)]">{d.rows.map(r => <tr key={r.id}>
            <td className={`${TD} min-w-[11rem]`}>
              <div className="font-medium" dir="auto">{r.name}</div>
              <div className="text-[11px] text-[var(--muted)]">{r.doctors} طبيب · {r.products} منتج</div>
              <div className="mt-1.5 lg:hidden"><StageBar c={r.stages} label={r.name} /></div>
            </td>
            <td className={`${TD} text-center tabular-nums font-medium ${r.up ? INK.ok : INK.mute}`}>{r.up}</td>
            <td className={`${TD} text-center tabular-nums font-medium ${r.down ? INK.bad : INK.mute}`}>{r.down}</td>
            <td className={`${TD} text-center tabular-nums font-semibold ${r.net > 0 ? INK.ok : r.net < 0 ? INK.bad : INK.mute}`} dir="ltr">{signed(r.net)}</td>
            {STAGES.map(s => <td key={s} className={`${TD} hidden text-center tabular-nums lg:table-cell ${r.stages[s] ? "" : INK.mute}`}>{r.stages[s]}</td>)}
          </tr>)}</tbody>
        </table></div>}
      </section>

      <section className="es-card !p-4">
        <div className="mb-3 flex flex-wrap items-baseline gap-2"><h3 className="es-card-title me-auto">المنتجات</h3><span className="text-[11.5px] text-[var(--muted)]">أطباء مندوب المنتج</span></div>
        {!d.products.length ? <Empty icon="products" title="لا توجد منتجات لها مندوب" /> : <ul className="space-y-3">{d.products.map(p => { const n = STAGES.reduce((s, k) => s + p.stages[k], 0); return <li key={p.id}>
          <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[13px]"><span className="min-w-0 truncate"><b className="font-medium text-[var(--ink)]" dir="auto">{p.name}</b>{p.rep && <span className="text-[var(--muted)]"> · {p.rep}</span>}</span>
            <span className="shrink-0 text-[11.5px] tabular-nums text-[var(--muted)]">{n} طبيب</span></div>
          <StageBar c={p.stages} label={p.name} />
        </li>; })}</ul>}
      </section>
    </>}
  </>;
}

/* ───────────────────────── samples ───────────────────────── */

type T = Samples["total"];
function Fig({ label, v, tone }: { label: string; v: string; tone?: string }) {
  return <div className="min-w-0"><div className="truncate text-[12px] text-[var(--muted)]">{label}</div><div className={`truncate text-[22px] font-light tabular-nums ${tone || "text-[var(--ink)]"}`}>{v}</div></div>;
}

function Table({ rows, head }: { rows: Array<T & { id: string; name: string }>; head: string }) {
  return <>
    <ul className="divide-y divide-[var(--border)] sm:hidden">{rows.map(r => <li key={r.id || "none"} className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{r.name}</div>
        <div className="text-[11.5px] tabular-nums text-[var(--muted)]">{num(r.units)} وحدة · <span className={r.converted ? INK.ok : ""}>حوّلت {r.converted}</span> · <span className={r.lost ? INK.bad : ""}>لم تتحوّل {r.lost}</span>{r.pending ? ` · في المهلة ${r.pending}` : ""}</div>
      </div>
      <div className="shrink-0 text-left leading-5"><div className={`text-[14px] font-semibold tabular-nums ${rateTone(r.rate)}`}>{r.rate === null ? "—" : `${r.rate}%`}</div><div className="text-[11px] tabular-nums text-[var(--muted)]">{r.sales ? sar(r.sales) : "—"}</div></div>
    </li>)}</ul>
    <div className="hidden sm:block"><table className="w-full text-[13px] text-[var(--ink)]">
    <thead><tr className="border-b border-[var(--border)]">
      <th className={`${TH} text-right`}>{head}</th><th className={TH}>الوحدات</th><th className={TH}>المحاولات</th>
      <th className={TH}>حوّلت</th><th className={TH}>لم تتحوّل</th><th className={TH}>في المهلة</th><th className={TH}>التحويل</th><th className={`${TH} text-left`}>مبيعات بعد العينات</th>
    </tr></thead>
    <tbody className="divide-y divide-[var(--border)]">{rows.map(r => <tr key={r.id || "none"}>
      <td className={`${TD} font-medium`} dir="auto">{r.name}</td>
      <td className={`${TD} text-center tabular-nums`}>{num(r.units)}</td>
      <td className={`${TD} text-center tabular-nums`}>{r.attempts}</td>
      <td className={`${TD} text-center tabular-nums ${r.converted ? INK.ok : INK.mute}`}>{r.converted}</td>
      <td className={`${TD} text-center tabular-nums ${r.lost ? INK.bad : INK.mute}`}>{r.lost}</td>
      <td className={`${TD} text-center tabular-nums ${r.pending ? "" : INK.mute}`}>{r.pending}</td>
      <td className={`${TD} text-center font-semibold tabular-nums ${rateTone(r.rate)}`}>{r.rate === null ? "—" : `${r.rate}%`}</td>
      <td className={`${TD} text-left tabular-nums`}>{r.sales ? sar(r.sales) : <span className={INK.mute}>—</span>}</td>
    </tr>)}</tbody>
  </table></div>
  </>;
}

const PERIODS = [30, 90, 180, 365] as const;
const PERIOD_AR: Record<number, string> = { 30: "30 يومًا", 90: "90 يومًا", 180: "6 أشهر", 365: "12 شهرًا" };

function SamplesView() {
  const [days, setDays] = useState<number>(90);
  const [d, setD] = useState<Samples | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { setD(null); void api<Samples>(`/api/sales?view=samples&days=${days}`).then(r => r.ok ? (setD(r.data), setErr("")) : setErr(r.error)); }, [days]);
  const t = d?.total;
  return <>
    <div className="es-card flex flex-wrap items-center justify-between gap-2 !p-3">
      <span className="text-[12px] text-[var(--muted)]">{d ? `عينات ${day(d.from)} – ${day(d.to)} · مهلة الطلب ${d.window} يومًا` : ""}</span>
      <div className={SEG}>{PERIODS.map(p => <button key={p} type="button" aria-pressed={days === p} onClick={() => setDays(p)} className={SEG_BTN}>{PERIOD_AR[p]}</button>)}</div>
    </div>
    {err && <Note tone="bad">{err}</Note>}
    {!d || !t ? <Shimmer n={3} h="h-32" /> : !t.attempts ? <section className="es-card"><Empty icon="samples" title="لا توجد عينات لعيادات مربوطة بدفترة في هذه الفترة" /></section> : <>
      <section className="es-card !p-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
          <Fig label="وحدات العينات" v={num(t.units)} />
          <Fig label="المحاولات" v={num(t.attempts)} />
          <Fig label="حوّلت لطلب" v={num(t.converted)} tone={INK.ok} />
          <Fig label="لم تتحوّل" v={num(t.lost)} tone={t.lost ? INK.bad : undefined} />
          <Fig label="في المهلة" v={num(t.pending)} />
          <Fig label="نسبة التحويل" v={t.rate === null ? "—" : `${t.rate}%`} tone={rateTone(t.rate)} />
          <Fig label="مبيعات بعد العينات" v={sar(t.sales)} />
        </div>
        {(t.existing > 0 || d.unlinked > 0) && <div className="mt-3 border-t border-[var(--border)] pt-2 text-[11.5px] text-[var(--muted)]">
          {t.existing > 0 && <span>{t.existing} محاولة لعملاء قائمين خارج النسبة</span>}{t.existing > 0 && d.unlinked > 0 && " · "}
          {d.unlinked > 0 && <span>{num(d.unlinked)} وحدة لعيادات غير مربوطة بدفترة خارج الحساب</span>}
        </div>}
      </section>
      <section className="es-card !p-4"><h3 className="es-card-title mb-2">المناديب</h3><Table rows={d.reps} head="المندوب" /></section>
      <section className="es-card !p-4"><h3 className="es-card-title mb-2">المنتجات</h3><Table rows={d.products} head="المنتج" /></section>
      <section className="es-card !p-4">
        <div className="mb-2 flex items-baseline gap-2"><h3 className="es-card-title">أطباء يأخذون عينات دون طلب</h3><span className="text-[12px] tabular-nums text-[var(--muted)]">{d.flagged.length}</span></div>
        {!d.flagged.length ? <div className="py-4 text-center text-[12.5px] text-[var(--muted)]">لا يوجد</div> : <ul className="divide-y divide-[var(--border)]">{d.flagged.map(x => <li key={x.id}>
          <Link href={`/doctors/${x.id}`} className="flex items-center gap-3 rounded-xl px-1 py-2.5 transition hover:bg-[var(--surface-2)]">
            <div className="min-w-0 flex-1"><div className="truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{x.name}</div>
              <div className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[x.clinic, x.rep].filter(Boolean).join(" · ")}</div></div>
            <div className="shrink-0 text-left text-[12px] leading-5">
              <div className="tabular-nums text-[var(--ink)]">{num(x.units)} وحدة{x.lost ? <span className={INK.bad}> · {x.lost} لم تتحوّل</span> : null}</div>
              <div className="text-[11px] text-[var(--muted)]">آخر عينة {day(x.last)}</div>
            </div>
          </Link>
        </li>)}</ul>}
      </section>
    </>}
  </>;
}
