"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { L, num, sar, short } from "@/lib/fmt";
import { CHART, Empty, INK, Note, Pill, Shimmer, TD, TH } from "@/components/ui";
import { addMonth, mName, MONTHS } from "./sales-ui";

type Change = { cur: number; ly: number | null; diff: number | null; pct: number | null };
type Row = Change & { key: string; name: string };
type Range = { from: string; to: string };
type PeriodView = { key: "mtd" | "ytd" | "month"; cur: Range; ly: Range; covered: boolean; total: Change; products: Row[]; reps: Row[]; cities: Row[] };
type Growth = { today: string; data_start: string | null; periods: PeriodView[]; trend: { year: number; months: Array<{ month: string; cur: number | null; ly: number | null }> } };
type Cust = { id: string; name: string; rep: string | null; value12: number; last: string };
type Movement = {
  month: string; as_of: string; data_start: string | null; reliable: boolean;
  counts: { new: number; returned: number; lost: number; net: number; active: number; active_before: number };
  concentration: { top10: number | null; top1: number | null; total: number; customers: number; top: { name: string; value: number } | null };
  history: Array<{ month: string; new: number; returned: number; lost: number; net: number; active: number }>;
  lists: Record<"new" | "returned" | "lost", { count: number; rows: Cust[] }>;
};

const PERIOD: Record<PeriodView["key"], string> = { mtd: "الشهر حتى اليوم", ytd: "منذ بداية السنة", month: "الشهر الماضي" };
const day = (d: string, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => new Date(`${d}T12:00:00Z`).toLocaleDateString(L, { ...o, timeZone: "UTC" });
const span = (r: Range) => r.from.slice(0, 7) === r.to.slice(0, 7) ? `${Number(r.from.slice(8))}–${day(r.to, { day: "numeric", month: "short", year: "numeric" })}` : `${day(r.from)} – ${day(r.to, { day: "numeric", month: "short", year: "numeric" })}`;
const signed = (n: number, f: (x: number) => string) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${f(Math.abs(n))}`;
const tone = (n: number | null) => n === null || n === 0 ? "mute" : n > 0 ? "ok" : "bad";
const sinceLabel = (start: string | null) => start ? `بيانات دفترة تبدأ من ${mName(start.slice(0, 7))}` : "لا توجد بيانات من دفترة بعد";

/** Change as a signed percent (or «جديد» when last year was zero), coloured by direction. */
function Pct({ c }: { c: Change }) {
  if (c.ly === null) return <span className="text-[var(--muted)]">—</span>;
  if (c.pct === null) return c.cur > 0 ? <Pill tone="ok">جديد</Pill> : <span className="text-[var(--muted)]">—</span>;
  return <b dir="ltr" className={`font-semibold tabular-nums ${INK[tone(c.pct)]}`}>{signed(c.pct, x => `${x}%`)}</b>;
}

/** «النمو»: sales against last year, and customer movement. Owner and sales manager, read-only. */
export default function GrowthTab({ today }: { today: string }) {
  const [view, setView] = useState<"sales" | "customers">("sales");
  return <div className="space-y-3">
    <div className="flex h-9 w-fit rounded-xl bg-[var(--surface-2)] p-0.5 text-[12.5px] font-medium">
      <button type="button" aria-pressed={view === "sales"} onClick={() => setView("sales")} className="rounded-[10px] px-3 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]">المبيعات</button>
      <button type="button" aria-pressed={view === "customers"} onClick={() => setView("customers")} className="rounded-[10px] px-3 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]">حركة العملاء</button>
    </div>
    {view === "sales" ? <SalesGrowth /> : <CustomerMovement today={today} />}
  </div>;
}

/* ───────────────────────── sales against last year ───────────────────────── */

function SalesGrowth() {
  const [d, setD] = useState<Growth | null>(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState<PeriodView["key"]>("ytd");
  const [by, setBy] = useState<"products" | "reps" | "cities">("products");
  useEffect(() => { void api<Growth>("/api/sales?view=growth").then(r => r.ok ? (setD(r.data), setErr("")) : setErr(r.error)); }, []);
  if (err) return <Note tone="bad">{err}</Note>;
  if (!d) return <Shimmer n={3} h="h-24" />;
  const p = d.periods.find(x => x.key === pick)!;
  const rows = p[by];
  const maxDiff = Math.max(1, ...rows.map(r => Math.abs(r.diff ?? 0)));
  return <>
    <div className="grid gap-2 sm:grid-cols-3">{d.periods.map(x => <button key={x.key} type="button" aria-pressed={pick === x.key} onClick={() => setPick(x.key)}
      className="es-card !p-4 text-right outline-none ring-[var(--accent-strong)] transition hover:bg-[var(--surface-2)] focus-visible:ring-2 aria-pressed:ring-2">
      <div className="flex items-center justify-between gap-2"><span className="text-[12.5px] font-medium text-[var(--ink)]">{PERIOD[x.key]}</span><span className="text-[11px] text-[var(--muted)]">{span(x.cur)}</span></div>
      <div className="mt-2 flex items-baseline gap-2"><span className="text-[24px] font-light tabular-nums text-[var(--ink)]">{num(x.total.cur)}</span><span className="text-[11.5px] text-[var(--muted)]">ر.س</span><span className="ms-auto"><Pct c={x.total} /></span></div>
      <div className="mt-1 text-[11.5px] text-[var(--muted)]">{x.covered ? <>العام الماضي <span className="tabular-nums">{sar(x.total.ly)}</span>{x.total.diff !== null && <> · <span dir="ltr" className="tabular-nums">{signed(x.total.diff, num)}</span></>}</> : "لا توجد بيانات للفترة نفسها من العام الماضي"}</div>
    </button>)}</div>

    <Trend t={d.trend} start={d.data_start} today={d.today} />

    <section className="es-card !p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="es-card-title me-auto">مصادر التغيّر · {PERIOD[p.key]}</h3>
        <div className="flex h-9 rounded-xl bg-[var(--surface-2)] p-0.5 text-[12.5px] font-medium">{([["products", "المنتجات"], ["reps", "المناديب"], ["cities", "المدن"]] as const).map(([k, l]) =>
          <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)} className="rounded-[10px] px-3 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]">{l}</button>)}</div>
      </div>
      {!p.covered && <Note className="mb-3">{sinceLabel(d.data_start)}، فلا تتوفر مقارنة بالفترة نفسها من العام الماضي. تظهر مبيعات الفترة فقط.</Note>}
      {!rows.length ? <Empty icon="sales" title="لا توجد مبيعات في هذه الفترة" /> : <div className="-mx-4 overflow-x-auto px-4"><table className="w-full text-[13px] sm:min-w-[560px] text-[var(--ink)]">
        <thead><tr className="border-b border-[var(--border)]"><th className={`${TH} text-right`}>{by === "products" ? "المنتج" : by === "reps" ? "المندوب" : "المدينة"}</th><th className={`${TH} text-left`}>الفترة</th>{p.covered && <><th className={`${TH} hidden text-left sm:table-cell`}>العام الماضي</th><th className={`${TH} text-left`}>التغيّر</th><th className={`${TH} hidden w-[22%] sm:table-cell`}><span className="sr-only">حجم التغيّر</span></th><th className={`${TH} text-left`}>%</th></>}</tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{rows.map(r => <tr key={r.key}>
          <td className={`${TD} font-medium`} dir="auto">{r.name}</td>
          <td className={`${TD} text-left tabular-nums`}>{num(r.cur)}</td>
          {p.covered && <>
            <td className={`${TD} hidden text-left tabular-nums text-[var(--muted)] sm:table-cell`}>{num(r.ly)}</td>
            <td className={`${TD} text-left tabular-nums font-medium ${INK[tone(r.diff)]}`} dir="ltr">{signed(r.diff ?? 0, num)}</td>
            <td className={`${TD} hidden sm:table-cell`}><DiffBar v={r.diff ?? 0} max={maxDiff} /></td>
            <td className={`${TD} text-left`}><Pct c={r} /></td>
          </>}
        </tr>)}</tbody>
      </table></div>}
    </section>
  </>;
}

/** A diverging bar from the centre: growth to the start side (right), decline to the end side. */
function DiffBar({ v, max }: { v: number; max: number }) {
  const w = `${Math.abs(v) / max * 50}%`;
  return <div className="relative h-2 rounded-full bg-[var(--surface-2)]" aria-hidden>
    <i className="absolute inset-y-0 w-px bg-[var(--border)]" style={{ right: "50%" }} />
    {v !== 0 && <i className="absolute inset-y-0 rounded-full" style={v > 0 ? { right: "50%", width: w, background: CHART.main, borderRadius: "9999px 0 0 9999px" } : { left: "50%", width: w, background: CHART.bad, borderRadius: "0 9999px 9999px 0" }} />}
  </div>;
}

/** Twelve months, this year beside last year: paired columns with one hover readout. */
function Trend({ t, start, today }: { t: Growth["trend"]; start: string | null; today: string }) {
  // the current month is partial: the readout opens on the last closed month and shows no % for the running one
  const running = today.slice(0, 7), done = t.months.filter(m => m.cur !== null);
  const lastDone = (done.filter(m => m.month < running).at(-1) ?? done.at(-1) ?? t.months[0]).month;
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...t.months.flatMap(m => [m.cur ?? 0, m.ly ?? 0]));
  const step = max > 0 ? Math.pow(10, Math.floor(Math.log10(max))) : 1, top = Math.ceil(max / step) * step;
  const focus = t.months.find(m => m.month === (hover ?? lastDone))!;
  const fc: Change = { cur: focus.cur ?? 0, ly: focus.ly, diff: focus.cur !== null && focus.ly !== null ? focus.cur - focus.ly : null, pct: focus.cur !== null && focus.ly ? Math.round((focus.cur - focus.ly) / focus.ly * 100) : null };
  const noLy = t.months.every(m => m.ly === null);
  return <section className="es-card !p-4">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <h3 className="es-card-title me-auto">المبيعات الشهرية</h3>
      <span className="flex items-center gap-1.5 text-[12px] text-[var(--ink-soft)]"><i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: CHART.main }} />{t.year}</span>
      <span className="flex items-center gap-1.5 text-[12px] text-[var(--ink-soft)]"><i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: CHART.mute }} />{t.year - 1}</span>
    </div>
    <div className="mt-1 flex min-h-5 flex-wrap items-baseline gap-x-3 text-[12px] text-[var(--muted)]" aria-live="polite">
      <b className="font-medium text-[var(--ink)]">{mName(focus.month, false)}{focus.month === running && <span className="font-normal text-[var(--muted)]"> حتى {day(today)}</span>}</b>
      <span>{t.year}: <span className="tabular-nums text-[var(--ink)]">{focus.cur === null ? "—" : sar(focus.cur)}</span></span>
      <span>{t.year - 1}: <span className="tabular-nums text-[var(--ink)]">{focus.ly === null ? "—" : sar(focus.ly)}</span></span>
      {focus.cur !== null && focus.month !== running && <Pct c={fc} />}
    </div>
    {noLy && <div className="mt-1 text-[11.5px] text-[var(--muted)]">{sinceLabel(start)}.</div>}
    <div className="relative mt-3 flex h-40 gap-1 border-b border-[var(--border)] pe-9" role="img" aria-label={`المبيعات الشهرية ${t.year} مقابل ${t.year - 1}`}>
      {[top, top / 2].map(v => <div key={v} className="pointer-events-none absolute inset-x-0 border-t border-[var(--border)]" style={{ bottom: `${v / top * 100}%` }}><span className="absolute -top-2 left-0 z-10 bg-[var(--surface)] ps-1 text-[10px] tabular-nums text-[var(--muted)]">{short(v)}</span></div>)}
      {t.months.map((m, i) => <button key={m.month} type="button" onMouseEnter={() => setHover(m.month)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(m.month)} onBlur={() => setHover(null)} onClick={() => setHover(m.month)}
        aria-label={`${MONTHS[i]}: ${t.year} ${m.cur === null ? "—" : sar(m.cur)}، ${t.year - 1} ${m.ly === null ? "—" : sar(m.ly)}`}
        className={`relative flex flex-1 items-end justify-center gap-[2px] rounded-t-md outline-none transition ${focus.month === m.month ? "bg-[var(--surface-2)]" : ""}`}>
        <i className="block w-full max-w-[14px] rounded-t-[4px]" style={{ height: `${(m.cur ?? 0) / top * 100}%`, background: CHART.main }} />
        <i className="block w-full max-w-[14px] rounded-t-[4px]" style={{ height: `${(m.ly ?? 0) / top * 100}%`, background: CHART.mute }} />
      </button>)}
    </div>
    <div className="mt-1.5 flex gap-1 pe-9 text-center text-[10px] text-[var(--muted)]">{t.months.map((m, i) => <span key={m.month} className="flex-1 truncate"><span className="sm:hidden">{i + 1}</span><span className="hidden sm:inline">{MONTHS[i]}</span></span>)}</div>
  </section>;
}

/* ───────────────────────── customer movement ───────────────────────── */

const GROUPS: Array<{ k: "new" | "returned" | "lost"; label: string; tone: "ok" | "mute" | "bad" }> = [{ k: "new", label: "عملاء جدد", tone: "ok" }, { k: "returned", label: "عملاء عائدون", tone: "mute" }, { k: "lost", label: "عملاء مفقودون", tone: "bad" }];

function CustomerMovement({ today }: { today: string }) {
  const cur = today.slice(0, 7);
  const [month, setMonth] = useState(addMonth(cur, -1));
  const [d, setD] = useState<Movement | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    setD(null);
    const r = await api<Movement>(`/api/sales?view=movement&month=${month}`);
    if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error);
  }, [month]);
  useEffect(() => { void load(); }, [load]);
  const c = d?.counts;
  return <>
    <div className="es-card flex flex-wrap items-center justify-between gap-2 !p-3">
      <span className="text-[12px] text-[var(--muted)]">{d ? (month === cur ? `حتى ${day(d.as_of, { day: "numeric", month: "long" })}` : "الشهر كاملًا") : ""}</span>
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label="الشهر السابق" onClick={() => setMonth(addMonth(month, -1))} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--ink)]">›</button>
        <span className="min-w-[6.5rem] text-center text-[13px] font-semibold text-[var(--ink)]">{mName(month)}</span>
        <button type="button" aria-label="الشهر التالي" disabled={month >= cur} onClick={() => setMonth(addMonth(month, 1))} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--ink)] disabled:opacity-40">‹</button>
      </div>
    </div>
    {err && <Note tone="bad">{err}</Note>}
    {!d ? <Shimmer n={3} h="h-24" /> : !d.reliable ? <section className="es-card"><Empty icon="reports" title={`${sinceLabel(d.data_start)}. تُحسب حركة العملاء بعد مرور 90 يومًا على بدايتها.`} /></section> : <>
      <section className="es-card !p-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <Fig className="col-span-2 sm:col-span-1" label="عملاء نشطون" value={c!.active} sub={<>بداية الشهر <span className="tabular-nums">{c!.active_before}</span></>} />
          <Fig label="جدد" value={c!.new} tone="ok" />
          <Fig label="عائدون" value={c!.returned} />
          <Fig label="مفقودون" value={c!.lost} tone={c!.lost ? "bad" : undefined} />
          <Fig label="الصافي" value={c!.net} signedValue tone={c!.net > 0 ? "ok" : c!.net < 0 ? "bad" : undefined} />
        </div>
        <div className="mt-4 grid gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-2">
          <Share label="أكبر 10 عملاء من مبيعات آخر 12 شهرًا" v={d.concentration.top10} />
          <Share label={d.concentration.top ? `أكبر عميل: ${d.concentration.top.name}` : "أكبر عميل"} v={d.concentration.top1} />
        </div>
      </section>
      {d.history.length > 1 && <History h={d.history} month={month} pick={setMonth} />}
      <div className="grid gap-3 lg:grid-cols-3">{GROUPS.map(g => <CustList key={g.k} title={g.label} tone={g.tone} list={d.lists[g.k]} lost={g.k === "lost"} />)}</div>
    </>}
  </>;
}

function Fig({ label, value, sub, tone, signedValue, className = "" }: { label: string; value: number; sub?: React.ReactNode; tone?: "ok" | "bad"; signedValue?: boolean; className?: string }) {
  return <div className={`min-w-0 ${className}`}><div className="text-[12px] text-[var(--muted)]">{label}</div>
    <div dir="ltr" className={`text-right text-[26px] font-light tabular-nums ${tone ? INK[tone] : "text-[var(--ink)]"}`}>{signedValue ? signed(value, String) : value}</div>
    {sub && <div className="text-[11px] text-[var(--muted)]">{sub}</div>}</div>;
}
function Share({ label, v }: { label: string; v: number | null }) {
  return <div className="min-w-0"><div className="flex items-baseline justify-between gap-2 text-[12px]"><span className="truncate text-[var(--ink-soft)]" dir="auto">{label}</span><b className="font-semibold tabular-nums text-[var(--ink)]">{v === null ? "—" : `${v}%`}</b></div>
    <div className="es-track mt-1.5"><i style={{ width: `${v ?? 0}%` }} /></div></div>;
}

/** Twelve months: gained customers (new, returned) above the line, lost below it; a column opens its month. */
function History({ h, month, pick }: { h: Movement["history"]; month: string; pick: (m: string) => void }) {
  const up = Math.max(1, ...h.map(x => x.new + x.returned)), down = Math.max(1, ...h.map(x => x.lost)), H = 112, upH = H * up / (up + down);
  return <section className="es-card !p-4">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <h3 className="es-card-title me-auto">آخر 12 شهرًا</h3>
      {([["جدد", CHART.main], ["عائدون", CHART.soft], ["مفقودون", CHART.bad]] as const).map(([l, c]) => <span key={l} className="flex items-center gap-1.5 text-[12px] text-[var(--ink-soft)]"><i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: c }} />{l}</span>)}
    </div>
    <div className="mt-3 flex gap-1" style={{ height: H }}>
      {h.map(x => <button key={x.month} type="button" onClick={() => pick(x.month)} aria-pressed={x.month === month} title={`${mName(x.month)}: جدد ${x.new} · عائدون ${x.returned} · مفقودون ${x.lost} · الصافي ${x.net}`}
        className="flex flex-1 flex-col items-center rounded-md outline-none transition hover:bg-[var(--surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--accent-strong)] aria-pressed:bg-[var(--surface-2)]">
        <span className="flex w-full flex-col items-center justify-end gap-[2px]" style={{ height: upH }}>
          {x.returned > 0 && <i className="block w-full max-w-[16px] rounded-t-[4px]" style={{ height: `${x.returned / up * (upH - 2)}px`, background: CHART.soft }} />}
          {x.new > 0 && <i className={`block w-full max-w-[16px] ${x.returned ? "" : "rounded-t-[4px]"}`} style={{ height: `${x.new / up * (upH - 2)}px`, background: CHART.main }} />}
        </span>
        <span className="block h-px w-full bg-[var(--border)]" />
        <span className="flex w-full flex-col items-center pt-[2px]" style={{ height: H - upH }}>
          {x.lost > 0 && <i className="block w-full max-w-[16px] rounded-b-[4px]" style={{ height: `${x.lost / down * (H - upH - 3)}px`, background: CHART.bad }} />}
        </span>
      </button>)}
    </div>
    <div className="mt-1.5 flex gap-1 text-center text-[10px] text-[var(--muted)]">{h.map(x => <span key={x.month} className="flex-1 truncate"><span className="sm:hidden">{Number(x.month.slice(5))}</span><span className="hidden sm:inline">{MONTHS[Number(x.month.slice(5)) - 1]}</span></span>)}</div>
  </section>;
}

function CustList({ title, tone, list, lost }: { title: string; tone: "ok" | "mute" | "bad"; list: { count: number; rows: Cust[] }; lost: boolean }) {
  const [all, setAll] = useState(false);
  const rows = all ? list.rows : list.rows.slice(0, 8);
  return <section className="es-card !p-4">
    <div className="mb-2 flex items-center gap-2"><h3 className="es-card-title me-auto">{title}</h3><Pill tone={tone}>{list.count}</Pill></div>
    {!list.count ? <div className="py-4 text-center text-[12.5px] text-[var(--muted)]">لا يوجد</div> : <>
      <div className="mb-1 flex justify-between px-1 text-[11px] text-[var(--muted)]"><span>العميل · المندوب</span><span>آخر 12 شهرًا</span></div>
      <ul className="divide-y divide-[var(--border)]">{rows.map(r => <li key={r.id} className="flex items-center gap-2 px-1 py-2">
        <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-medium text-[var(--ink)]" dir="auto">{r.name}</div>
          <div className="truncate text-[11px] text-[var(--muted)]">{r.rep || "بلا مندوب"}{lost && r.last ? ` · آخر شراء ${day(r.last, { day: "numeric", month: "short", year: "numeric" })}` : ""}</div></div>
        <span className="shrink-0 text-[12.5px] tabular-nums text-[var(--ink)]">{num(r.value12)}</span>
      </li>)}</ul>
      {list.rows.length > 8 && <button type="button" onClick={() => setAll(!all)} className="mt-2 w-full rounded-xl py-2 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--surface-2)]">{all ? "عرض أقل" : `عرض الكل (${list.count})`}</button>}
    </>}
  </section>;
}
