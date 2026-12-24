"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Icon } from "@/components/Icon";
import { Empty, Note, Pill, Shimmer } from "@/components/ui";
import { Bar, type Both, money, NO_PRICE, Pair, type Period, PeriodSwitch, periodQuery, toneOf, units, unitsOf } from "./sales-ui";
import Distribute from "./Distribute";
import DoctorsFollow from "./DoctorsFollow";

type Summary = {
  target: Both; sales: Both; pct: number | null; remaining: Both; per_day: Both; days_left: number; days_passed: number; work_days: number;
  projected: Both | null; projected_pct: number | null; target_to_date: Both;
};
type ProdLine = { product_id: string; name: string; target: Both; sales: Both; gap: number; pct: number | null };
type ClinicRow = { clinic_id: string; clinic: string; city: string; target: Both; sales: Both; gap: number; pct: number | null; products: ProdLine[] };
type Follow = {
  today: string; from: string; to: string; summary: Summary; unpriced?: string[]; clinics: ClinicRow[];
  out: Both & { clinics: Array<{ clinic_id: string | null; clinic: string; city: string; sales: Both }> };
  products: Array<{ id: string; name: string; color: string; price: number | null; target: Both; sales: Both; gap: number; pct: number | null }>;
  rep: { id: string; name: string }; can_edit: boolean;
};
type Invoice = { invoice_id: string; no: string; date: string; amount: number; units: number; items: string };

/**
 * One rep's sales: the sticky summary bar, «المتابعة» (doctors' next steps and samples waiting for an order, products, clinics by
 * shortfall, «خارج التوزيع») and «توزيع الهدف».
 * The rep sees himself; the owner and the sales manager open a rep from «الفريق» (`rep` set).
 */
export default function RepView({ rep, today, owner = false, onBack }: { rep?: { id: string; name: string }; today: string; owner?: boolean; onBack?: () => void }) {
  const [period, setPeriod] = useState<Period>({ kind: "month", month: today.slice(0, 7) });
  const [tab, setTab] = useState<"follow" | "split">("follow");
  const [d, setD] = useState<Follow | null>(null);
  const [err, setErr] = useState("");
  const q = rep ? `&rep=${rep.id}` : "";
  const load = useCallback(async () => {
    const r = await api<Follow>(`/api/sales?view=follow&${periodQuery(period)}${q}`);
    if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error);
  }, [period, q]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    try { const t = sessionStorage.getItem("sales-rep-tab"); if (t === "split" || t === "follow") setTab(t); } catch { /* ignore */ }
    const u = new URLSearchParams(window.location.search).get("tab"); if (u === "split") setTab("split");
  }, []);
  const go = (t: "follow" | "split") => { setTab(t); try { sessionStorage.setItem("sales-rep-tab", t); } catch { /* ignore */ } };
  const year = period.kind === "year" ? period.year : Number(period.month.slice(0, 4));

  return <div className="mt-3 space-y-3">
    <SummaryBar d={d} period={period} setPeriod={setPeriod} today={today} rep={rep} onBack={onBack} />
    <div className="es-tabs">
      <button type="button" aria-pressed={tab === "follow"} onClick={() => go("follow")} className="es-tabpill !h-10"><Icon name="sales" size={16} />المتابعة</button>
      <button type="button" aria-pressed={tab === "split"} onClick={() => go("split")} className="es-tabpill !h-10"><Icon name="calendar" size={16} />توزيع الهدف</button>
    </div>
    {err && <Note tone="bad">{err}</Note>}
    {!rep && tab === "follow" && <Link href="/competitors" className="es-card flex items-center gap-3 !p-3.5 transition hover:bg-[var(--surface-2)]">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--accent-text)]"><Icon name="flag" size={17} /></span>
      <span className="min-w-0 flex-1"><b className="block text-[13.5px] font-semibold text-[var(--ink)]">كيف ترد على المنافسين</b><span className="block truncate text-[11.5px] text-[var(--muted)]">بطاقات المنتجات المنافسة لمنتجاتك ونقاط الرد الموثّقة</span></span>
      <Icon name="chevron-left" size={16} className="shrink-0 text-[var(--muted)]" />
    </Link>}
    {tab === "follow" && (!d ? <Shimmer n={3} h="h-20" /> : <FollowTab d={d} repQ={q} period={period} />)}
    {tab === "split" && <Distribute rep={rep?.id || null} year={year} today={today} owner={owner} readOnly={!!rep && !owner} onSaved={() => void load()} />}
  </div>;
}

function Fig({ label, v, tone, sub }: { label: string; v: Both; tone?: "ok" | "warn" | "bad" | "mute"; sub?: string }) {
  return <div className="min-w-0">
    <div className="truncate text-[11px] text-[var(--muted)]">{label}</div>
    <div className={`truncate text-[15px] font-semibold tabular-nums ${tone === "bad" ? "text-[var(--danger)]" : tone === "warn" ? "text-[var(--warn)]" : tone === "ok" ? "text-[var(--accent-text)]" : "text-[var(--ink)]"}`}>{money(v.amount)}</div>
    <div className={`text-[11px] tabular-nums text-[var(--muted)] ${v.by ? "leading-4" : "truncate"}`} dir="auto">{sub ?? unitsOf(v)}</div>
  </div>;
}

/** Target, sales, %, remaining and the need per working day — money and units — with the month/year switch. Sticks to the top. */
function SummaryBar({ d, period, setPeriod, today, rep, onBack }: { d: Follow | null; period: Period; setPeriod: (p: Period) => void; today: string; rep?: { id: string; name: string }; onBack?: () => void }) {
  const s = d?.summary;
  const pos = (b: Both): Both => ({ amount: Math.max(0, b.amount ?? 0), units: b.units === null ? null : Math.max(0, b.units), ...(b.by ? { by: b.by.filter(x => x.units > 0) } : {}) });
  return <section className="es-card sticky top-[calc(env(safe-area-inset-top)+4.75rem)] z-20 !p-3 lg:top-3 shadow-[0_10px_24px_-18px_rgba(16,40,44,.5)]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {onBack && <button type="button" onClick={onBack} aria-label="رجوع للفريق" className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--ink)]">→</button>}
        {rep && <b className="truncate text-[14px] font-semibold text-[var(--ink)]">{rep.name}</b>}
      </div>
      <PeriodSwitch p={period} set={setPeriod} today={today} />
    </div>
    {!s ? <div className="mt-3 h-16 animate-pulse rounded-xl bg-[var(--surface-2)]" /> : <>
      <div className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2 sm:grid-cols-5">
        <Fig label="الهدف" v={s.target} />
        <Fig label="المبيعات" v={s.sales} tone={toneOf(s.pct)} />
        <div className="min-w-0"><div className="text-[11px] text-[var(--muted)]">الإنجاز</div><div className={`text-[20px] font-semibold tabular-nums ${s.pct === null ? "text-[var(--muted)]" : toneOf(s.pct) === "bad" ? "text-[var(--danger)]" : toneOf(s.pct) === "warn" ? "text-[var(--warn)]" : "text-[var(--accent-text)]"}`}>{s.pct === null ? "—" : `${s.pct}%`}</div></div>
        <Fig label="المتبقي" v={pos(s.remaining)} />
        {s.days_left > 0 ? <Fig label={`يوميًا · ${s.days_left} يوم عمل`} v={s.per_day} />
          : <div className="min-w-0"><div className="text-[11px] text-[var(--muted)]">يوميًا</div><div className="text-[12.5px] leading-6 text-[var(--muted)]">انتهت أيام العمل</div></div>}
      </div>
      <div className="mt-2.5"><Bar pct={s.pct} /></div>
      {s.projected && <div className="mt-2 text-[11.5px] text-[var(--muted)]">المتوقع آخر الشهر بالمعدل الحالي: <b className="font-semibold tabular-nums text-[var(--ink)]">{money(s.projected.amount)}</b>{s.projected_pct !== null && <> ({s.projected_pct}%)</>}</div>}
      {!s.target.amount && !s.target.units && <div className="mt-2 text-[11.5px] text-[var(--muted)]">لا يوجد هدف لهذه الفترة بعد.</div>}
      {!!d?.unpriced?.length && <Note tone="warn" className="mt-2">هدف {d.unpriced.join("، ")} بالوحدات ولا يوجد له سعر في دفترة، فمبلغه غير محسوب ضمن الهدف أعلاه.</Note>}
    </>}
  </section>;
}

function FollowTab({ d, repQ, period }: { d: Follow; repQ: string; period: Period }) {
  const [open, setOpen] = useState<string | null>(null);
  return <div className="space-y-3">
    <DoctorsFollow repQ={repQ} />
    <section className="es-card !p-4">
      <h3 className="mb-2 text-[14px] font-semibold text-[var(--ink)]">المنتجات</h3>
      {!d.products.length ? <Empty icon="products" title="لا يوجد منتج مسؤول عنه بعد" /> : <div className="divide-y divide-[var(--border)]">{[...d.products].sort((a, b) => b.gap - a.gap).map(p => <div key={p.id} className="flex items-center gap-3 py-2.5">
        <i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
        <div className="min-w-0 flex-1"><div className="truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{p.name}</div>
          <div className="text-[11px] text-[var(--muted)]">{p.id === "other" ? "مبيعات منتجات لم تعد معه" : p.price ? `سعر دفترة ${money(p.price)}` : NO_PRICE}</div>
          <div className="mt-1.5"><Bar pct={p.pct} /></div></div>
        <div className="grid shrink-0 grid-cols-2 gap-3 text-[12.5px]"><Pair v={p.sales} tone={toneOf(p.pct)} /><Pair v={p.target} /></div>
      </div>)}</div>}
    </section>

    <section className="es-card !p-4">
      <div className="mb-2 flex items-baseline justify-between gap-2"><h3 className="text-[14px] font-semibold text-[var(--ink)]">العيادات</h3><span className="text-[11px] text-[var(--muted)]">الأكبر نقصًا أولًا · المبيع / الهدف</span></div>
      {!d.clinics.length && !d.out.clinics.length ? <Empty icon="clinic" title="لا يوجد توزيع على العيادات ولا مبيعات في هذه الفترة" /> : <div className="space-y-1.5">
        {d.clinics.map(c => { const k = c.clinic_id, on = open === k; return <div key={k} className="rounded-2xl bg-[var(--surface-2)]">
          <button type="button" onClick={() => setOpen(on ? null : k)} aria-expanded={on} className="flex w-full items-center gap-3 p-3 text-right">
            <div className="min-w-0 flex-1"><div className="truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{c.clinic}</div>
              <div className="text-[11px] text-[var(--muted)]">{c.city || "—"}{c.gap > 0 ? <> · ينقص <b className={`font-medium ${c.pct !== null && c.pct < 85 ? "text-[var(--danger)]" : "text-[var(--warn)]"}`}>{money(c.gap)}</b></> : <> · <span className="text-[var(--accent-text)]">مكتمل</span></>}</div>
              <div className="mt-1.5"><Bar pct={c.pct} /></div></div>
            <div className="grid shrink-0 grid-cols-2 gap-3 text-[12.5px]"><Pair v={c.sales} tone={toneOf(c.pct)} /><Pair v={c.target} /></div>
          </button>
          {on && <div className="es-fade border-t border-[var(--border)] p-3">
            <div className="space-y-1">{c.products.map(p => <div key={p.product_id} className="flex items-center justify-between gap-2 text-[12px]"><span className="truncate text-[var(--ink)]" dir="auto">{p.name}</span><span className="tabular-nums text-[var(--muted)]">{money(p.sales.amount)} / {money(p.target.amount)} · {units(p.sales.units)} / {units(p.target.units)}</span></div>)}</div>
            <Invoices clinic={k} repQ={repQ} period={period} />
          </div>}
        </div>; })}
        {(d.out.amount !== 0 || d.out.clinics.length > 0) && <div className="rounded-2xl border border-dashed border-[var(--border)]">
          <button type="button" onClick={() => setOpen(open === "out" ? null : "out")} aria-expanded={open === "out"} className="flex w-full items-center gap-3 p-3 text-right">
            <div className="min-w-0 flex-1"><div className="flex items-center gap-2 text-[13.5px] font-medium text-[var(--ink)]">خارج التوزيع <Pill>{d.out.clinics.length} عميل</Pill></div>
              <div className="text-[11px] text-[var(--muted)]">مبيعات لعيادات أو منتجات ليست في توزيعك لهذه الفترة</div></div>
            <Pair v={d.out} />
          </button>
          {open === "out" && <div className="es-fade space-y-1 border-t border-[var(--border)] p-3">{d.out.clinics.map(o => <OutRow key={o.clinic_id || o.clinic} o={o} repQ={repQ} period={period} />)}</div>}
        </div>}
      </div>}
    </section>
  </div>;
}

function OutRow({ o, repQ, period }: { o: Follow["out"]["clinics"][number]; repQ: string; period: Period }) {
  const [on, setOn] = useState(false);
  return <div className="rounded-xl bg-[var(--surface-2)]">
    <button type="button" disabled={!o.clinic_id} onClick={() => setOn(!on)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-right text-[12.5px]">
      <span className="min-w-0 truncate text-[var(--ink)]" dir="auto">{o.clinic}{o.city ? <span className="text-[var(--muted)]"> · {o.city}</span> : null}</span><Pair v={o.sales} />
    </button>
    {on && o.clinic_id && <div className="px-3 pb-2"><Invoices clinic={o.clinic_id} repQ={repQ} period={period} /></div>}
  </div>;
}

/** A clinic's invoices in the period (only the rep's product lines). */
function Invoices({ clinic, repQ, period }: { clinic: string; repQ: string; period: Period }) {
  const [rows, setRows] = useState<Invoice[] | null>(null);
  useEffect(() => { void api<{ invoices: Invoice[] }>(`/api/sales?view=invoices&clinic=${clinic}&${periodQuery(period)}${repQ}`).then(r => setRows(r.ok ? r.data.invoices : [])); }, [clinic, repQ, period]);
  if (!rows) return <div className="mt-2 h-10 animate-pulse rounded-xl bg-[var(--surface)]" />;
  return <div className="mt-2">
    <div className="mb-1 text-[11px] font-medium text-[var(--muted)]">الفواتير ({rows.length})</div>
    {!rows.length ? <div className="text-[12px] text-[var(--muted)]">لا توجد فواتير في هذه الفترة</div> : <div className="space-y-1">{rows.map(i => <div key={i.invoice_id} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface)] px-3 py-2 text-[12px]">
      <span className="min-w-0"><b className="font-medium tabular-nums text-[var(--ink)]" dir="ltr">{i.no}</b> <span className="text-[var(--muted)]">· {i.date}</span><div className="truncate text-[11px] text-[var(--muted)]" dir="auto">{i.items}</div></span>
      <span className="shrink-0 text-left tabular-nums"><b className="font-medium text-[var(--ink)]">{money(i.amount)}</b><div className="text-[11px] text-[var(--muted)]">{units(i.units)}</div></span>
    </div>)}</div>}
  </div>;
}
