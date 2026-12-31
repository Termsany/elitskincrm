"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import type { HubData, Kpi, Tone } from "@/lib/report-hub";

/** The five decision reports, used on screen and (with print) in the PDF pages — same look, all rows when printed. */
export type Pick = (p: { repId?: string; city?: string; view?: string }) => void;
type P<K extends keyof HubData> = { d: HubData[K]; pick?: Pick; print?: boolean };

const n0 = (n: number | null | undefined) => n === null || n === undefined ? "—" : Math.round(n).toLocaleString("en-US");
const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `${n0(n)} ر.س`;
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const TONE: Record<Tone, string> = { good: "text-[var(--accent-text)]", warn: "text-[var(--warn)]", bad: "text-[var(--danger)]", info: "text-[var(--ink)]" };
const BAR: Record<Tone, string> = { good: "var(--accent-strong)", warn: "var(--warn)", bad: "var(--danger)", info: "var(--ink-soft)" };

function Delta({ v, invert = false }: { v: number | null | undefined; invert?: boolean }) {
  if (v === null || v === undefined) return <span className="text-[11px] text-[var(--muted)]">—</span>;
  const up = v >= 0, good = invert ? !up : up;
  return <span className="es-delta" data-tone={v === 0 ? "flat" : good ? "up" : "down"}><b>{v === 0 ? "0%" : `${up ? "+" : "−"}${Math.abs(v)}%`}</b></span>;
}

function Section({ title, right, children, print }: { title: string; right?: React.ReactNode; children: React.ReactNode; print?: boolean }) {
  return <section className={`es-card min-w-0 ${print ? "break-inside-avoid-page" : ""}`}>
    <div className="mb-3 flex flex-wrap items-center gap-2"><h3 className="es-card-title">{title}</h3><div className="ms-auto">{right}</div></div>{children}</section>;
}

function KpiTile({ k, onClick }: { k: Kpi; onClick?: () => void }) {
  const v = k.unit === "sar" ? sar(k.value) : k.unit === "pct" ? `${k.value}%` : n0(k.value);
  const d = k.prev ? Math.round((k.value - k.prev) / Math.abs(k.prev) * 100) : null;
  const p = k.target ? Math.min(100, Math.round(k.value / k.target * 100)) : null;
  const Tag = onClick ? "button" : "div";
  return <Tag type={onClick ? "button" : undefined} onClick={onClick} className="es-card es-card-in min-w-0 !p-4 text-right transition hover:bg-[var(--surface-2)]">
    <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--muted)]"><span className="truncate">{k.label}</span>{k.prev !== null && <Delta v={d} />}</div>
    <div className={`es-num es-num-fit mt-2 truncate ${TONE[k.tone]}`}>{v}</div>
    {p !== null && k.unit !== "pct" && k.id !== "score" ? <div className="mt-2.5"><div className="es-track"><i style={{ width: `${p}%`, background: BAR[k.tone] }} /></div>
      <div className="mt-1.5 truncate text-[11px] text-[var(--muted)]">{p}% من {k.unit === "sar" ? sar(k.target) : n0(k.target)}</div></div>
      : k.prev !== null ? <div className="mt-1.5 truncate text-[11px] text-[var(--muted)]">الفترة السابقة {k.unit === "sar" ? sar(k.prev) : n0(k.prev)}</div> : null}
  </Tag>;
}

/** Horizontal bars for a ranked list. */
function Bars({ rows, onPick, money = true }: { rows: Array<{ label: string; value: number; sub?: React.ReactNode; key?: string }>; onPick?: (k: string) => void; money?: boolean }) {
  const max = Math.max(1, ...rows.map(r => Math.abs(r.value)));
  return <ul className="space-y-3">{rows.map(r => <li key={r.key || r.label}>
    <button type="button" disabled={!onPick} onClick={() => onPick?.(r.key || r.label)} className="w-full text-right disabled:cursor-default">
      <div className="flex items-baseline justify-between gap-2 text-[13px]"><span className="truncate text-[var(--ink)]" dir="auto">{r.label}</span><span className="flex shrink-0 items-center gap-2 font-medium tabular-nums text-[var(--ink)]">{money ? sar(r.value) : n0(r.value)} {r.sub}</span></div>
      <div className="es-track mt-1.5"><i style={{ width: `${Math.abs(r.value) / max * 100}%` }} /></div>
    </button></li>)}</ul>;
}

type Col<T> = { key: keyof T & string; label: string; fmt?: (v: T[keyof T], r: T) => React.ReactNode; num?: boolean };
/** Sortable table; on screen shows the first rows with "show all", printed shows everything. */
function RankTable<T extends Record<string, unknown>>({ rows, cols, onRow, print, first = 12, empty = "لا توجد بيانات" }: { rows: T[]; cols: Array<Col<T>>; onRow?: (r: T) => void; print?: boolean; first?: number; empty?: string }) {
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null); const [all, setAll] = useState(false);
  const list = useMemo(() => !sort ? rows : [...rows].sort((a, b) => { const x = a[sort.k], y = b[sort.k]; return (typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "ar")) * sort.dir; }), [rows, sort]);
  if (!rows.length) return <p className="py-5 text-center text-sm text-[var(--muted)]">{empty}</p>;
  const shown = print || all ? list : list.slice(0, first);
  return <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6"><table className="w-full text-[13px] text-[var(--ink)]">
    <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]">{cols.map(c => <th key={c.key} className={`whitespace-nowrap p-2 font-normal ${c.num ? "text-center" : "text-right"}`}>
      {print ? c.label : <button type="button" onClick={() => setSort(s => ({ k: c.key, dir: s?.k === c.key && s.dir === -1 ? 1 : -1 }))} aria-pressed={sort?.k === c.key} className={sort?.k === c.key ? "font-semibold text-[var(--ink)]" : "hover:text-[var(--ink)]"}>{c.label}{sort?.k === c.key ? (sort.dir === -1 ? " ↓" : " ↑") : ""}</button>}</th>)}</tr></thead>
    <tbody className="divide-y divide-[var(--border)]">{shown.map((r, i) => <tr key={i} onClick={onRow ? () => onRow(r) : undefined} className={onRow && !print ? "cursor-pointer transition hover:bg-[var(--surface-2)]" : ""}>
      {cols.map(c => <td key={c.key} className={`p-2 ${c.num ? "text-center tabular-nums" : ""}`} dir={c.num ? undefined : "auto"}>{c.fmt ? c.fmt(r[c.key], r) : (r[c.key] as React.ReactNode) ?? "—"}</td>)}</tr>)}</tbody>
  </table>{!print && list.length > first && <button type="button" onClick={() => setAll(x => !x)} className="es-btn-soft mt-3 w-full">{all ? "عرض أقل" : `كل الصفوف (${list.length})`}</button>}</div>;
}

export function SummaryView({ d, pick, print }: P<"summary">) {
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{d.kpis.map(k => <KpiTile key={k.id} k={k} onClick={pick && !print ? () => pick({ view: k.view }) : undefined} />)}</div>
    <Section print={print} title="بحاجة إلى قرارك" right={d.more ? <span className="text-[12px] text-[var(--muted)]">+{d.more} آخرون</span> : null}>
      {!d.decisions.length ? <p className="py-4 text-center text-sm text-[var(--accent-text)]">لا يوجد ما هو عاجل</p> : <ol className="space-y-2">{d.decisions.map((x, i) => <li key={i}>
        <Link href={x.href} className="group flex items-start gap-3 rounded-2xl bg-[var(--surface-2)] p-3 transition hover:bg-[var(--surface-3)]">
          <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold tabular-nums ${x.level === "danger" ? "bg-[color-mix(in_oklab,var(--danger)_14%,var(--surface))] text-[var(--danger)]" : "bg-[color-mix(in_oklab,var(--warn)_16%,var(--surface))] text-[var(--warn)]"}`}>{i + 1}</span>
          <span className="min-w-0 flex-1"><b className="block text-[14px] font-medium text-[var(--ink)]" dir="auto">{x.text}</b>{x.detail && <span className="text-[12px] text-[var(--muted)]" dir="auto">{x.detail}</span>}
            {(x.assignee || x.action) && <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">{x.assignee && <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent-text)]">{x.assignee}</span>}{x.action && <span className="text-[var(--muted)]">{x.action}</span>}</span>}
          </span>
          {!print && <span className="shrink-0 self-center text-[var(--muted)] transition group-hover:-translate-x-1" aria-hidden><Icon name="chevron-left" size={16} /></span>}
        </Link></li>)}</ol>}
    </Section>
  </div>;
}

type RepRow = HubData["reps"]["rows"][number];
const pctTone = (v: number | null) => v === null ? "text-[var(--muted)]" : v >= 80 ? "text-[var(--accent-text)]" : v >= 60 ? "text-[var(--warn)]" : "text-[var(--danger)]";
const Pct = ({ v }: { v: number | null }) => <span className={pctTone(v)}>{v === null ? "—" : `${v}%`}</span>;
/** The ranking's columns: one definition for the table, the phone rows and the comparison. Expenses and returns only reach the owner. */
const REP_COLS: Array<{ label: string; get: (r: RepRow) => number | null; show: (r: RepRow) => React.ReactNode; owner?: boolean }> = [
  { label: "التقييم", get: r => r.score, show: r => <span className="inline-flex items-center gap-1.5"><b className={`text-[15px] ${pctTone(r.score)}`}>{r.score ?? "—"}</b>{r.score !== null && r.prev !== null && <span className="es-delta" data-tone={r.score > r.prev ? "up" : r.score < r.prev ? "down" : "flat"}><b>{r.score > r.prev ? `+${r.score - r.prev}` : r.score - r.prev}</b></span>}</span> },
  { label: "الخطة", get: r => r.plan, show: r => <Pct v={r.plan} /> },
  { label: "الهدف", get: r => r.salesPct, show: r => <Pct v={r.salesPct} /> },
  { label: "المبيعات", get: r => r.sales, show: r => n0(r.sales) },
  { label: "الزيارات", get: r => r.visits, show: r => n0(r.visits) },
  { label: "فئة A", get: r => r.a ? r.a.done : null, show: r => r.a ? `${r.a.done}/${r.a.need}` : "—" },
  { label: "الجودة", get: r => r.quality, show: r => <Pct v={r.quality} /> },
  { label: "المصروفات", get: r => r.expenses ?? null, show: r => n0(r.expenses), owner: true },
  { label: "العائد", get: r => r.returns ?? null, show: r => r.returns === null || r.returns === undefined ? "—" : `${r.returns} ضعف`, owner: true },
];

/** «المناديب» in Reports: the month's ranking and a side-by-side comparison of two reps. Each row opens the rep's profile. */
export function RepsView({ d, print }: P<"reps">) {
  const [cmp, setCmp] = useState<string[]>([]);
  const [sort, setSort] = useState(0);
  const owner = d.rows.some(r => "expenses" in r);
  const cols = REP_COLS.filter(c => !c.owner || owner);
  const rows = useMemo(() => [...d.rows].sort((a, b) => (cols[sort].get(b) ?? -1e9) - (cols[sort].get(a) ?? -1e9)), [d.rows, cols, sort]);
  const pair = d.rows.filter(r => cmp.includes(r.id));
  const pickRep = (id: string) => setCmp(c => c.includes(id) ? c.filter(x => x !== id) : [...c.slice(-1), id]);
  if (!rows.length) return <section className="es-card"><p className="py-6 text-center text-sm text-[var(--muted)]">لا مناديب نشطون</p></section>;
  return <div className="space-y-4">
    {pair.length === 2 && !print && <section className="es-card es-card-in">
      <div className="flex items-center gap-2"><h3 className="es-card-title flex-1">مقارنة</h3><button type="button" onClick={() => setCmp([])} className="text-[12.5px] text-[var(--muted)] hover:text-[var(--ink)]">إغلاق</button></div>
      <table className="mt-3 w-full table-fixed text-[13px]"><thead><tr className="text-[12px] text-[var(--muted)]"><th className="w-[34%] p-2 text-right font-normal" />{pair.map(r => <th key={r.id} className="truncate p-2 text-center font-medium text-[var(--ink)]" dir="auto">{r.name}</th>)}</tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{cols.map(c => { const [a, b] = pair.map(c.get); return <tr key={c.label}><td className="p-2 text-[12px] text-[var(--muted)]">{c.label}</td>
          {pair.map((r, i) => { const v = i ? b : a, o = i ? a : b; return <td key={r.id} className={`p-2 text-center tabular-nums ${v !== null && o !== null && v > o ? "font-semibold" : ""}`}>{c.show(r)}</td>; })}</tr>; })}
          <tr><td className="p-2 text-[12px] text-[var(--muted)]">الأولى بالتحسين</td>{pair.map(r => <td key={r.id} className="p-2 text-center text-[12px]">{r.weakest || "—"}</td>)}</tr></tbody></table>
    </section>}
    <section className="es-card es-card-in !px-2 sm:!px-4">
      <div className="flex flex-wrap items-center gap-2 px-2"><h3 className="es-card-title flex-1">ترتيب المناديب · {MONTHS[Number(d.month.slice(5, 7)) - 1]}</h3>
        {!print && <span className="text-[12px] text-[var(--muted)]">{cmp.length === 1 ? "اختر مندوبًا آخر للمقارنة" : "حدّد اثنين للمقارنة"}</span>}</div>
      <div className="mt-3 hidden md:block"><table className="w-full text-[13px]">
        <thead><tr className="border-b border-[var(--border)] text-[12px] text-[var(--muted)]">{!print && <th className="w-8" />}<th className="p-2 text-right font-normal">المندوب</th>
          {cols.map((c, i) => <th key={c.label} className="whitespace-nowrap p-2 text-center font-normal">{print ? c.label : <button type="button" onClick={() => setSort(i)} aria-pressed={sort === i} className={sort === i ? "font-semibold text-[var(--ink)]" : "hover:text-[var(--ink)]"}>{c.label}</button>}</th>)}
          <th className="p-2 text-right font-normal">الأولى بالتحسين</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{rows.map((r, i) => <tr key={r.id} className="hover:bg-[var(--surface-2)]">
          {!print && <td className="p-2"><input type="checkbox" aria-label={`قارن ${r.name}`} checked={cmp.includes(r.id)} onChange={() => pickRep(r.id)} className="h-4 w-4 accent-[var(--accent-strong)]" /></td>}
          <td className="p-2"><Link href={`/admin/reps/${r.id}`} className="flex items-center gap-2 hover:underline"><span className="w-5 text-[11.5px] tabular-nums text-[var(--muted)]">{i + 1}</span><span className="truncate font-medium text-[var(--ink)]" dir="auto">{r.name}</span></Link></td>
          {cols.map(c => <td key={c.label} className="whitespace-nowrap p-2 text-center tabular-nums">{c.show(r)}</td>)}
          <td className="p-2 text-[12px] text-[var(--ink-soft)]">{r.weakest || "—"}</td></tr>)}</tbody>
      </table></div>
      <ul className="mt-2 divide-y divide-[var(--border)] md:hidden">{rows.map((r, i) => <li key={r.id} className="flex items-center gap-2.5 px-2 py-3">
        {!print && <input type="checkbox" aria-label={`قارن ${r.name}`} checked={cmp.includes(r.id)} onChange={() => pickRep(r.id)} className="h-4 w-4 shrink-0 accent-[var(--accent-strong)]" />}
        <Link href={`/admin/reps/${r.id}`} className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="text-[11.5px] tabular-nums text-[var(--muted)]">{i + 1}</span><b className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{r.name}</b></div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-[11.5px] tabular-nums text-[var(--muted)]"><span>الخطة <Pct v={r.plan} /></span><span>الهدف <Pct v={r.salesPct} /></span><span>{r.visits} زيارة</span></div></Link>
        {cols[0].show(r)}
      </li>)}</ul>
      {d.house && <p className="mt-2 border-t border-[var(--border)] px-2 pt-3 text-[13px] text-[var(--ink-soft)]">{d.house.name} (مبيعات الشركة، خارج الترتيب): <b className="font-semibold tabular-nums text-[var(--ink)]">{sar(d.house.sales)}</b>{d.house.target > 0 && <> من هدف {sar(d.house.target)}</>}</p>}
    </section>
  </div>;
}

function ClinicDrawer({ clinicId, onClose }: { clinicId: string; onClose: () => void }) {
  const [d, setD] = useState<{ name: string; city: string; doctors: Array<{ name: string; classification: string; visits: number; last_visit: string | null }>; products: Array<{ product: string; presented: number; interested: number; sampled: number }>; recentVisits: Array<{ date: string; doctor: string; rep: string; status: string; notes: string }> } | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/reports/clinic?id=${clinicId}`).then(r => r.ok ? r.json() : null).catch(() => null);
    if (r) setD(r);
  }, [clinicId]);
  useEffect(() => { void load(); }, [load]);
  return <div className="fixed inset-0 z-[60] bg-[color-mix(in_oklab,var(--ink)_28%,transparent)] backdrop-blur-[2px]" onClick={onClose}>
    <section dir="rtl" role="dialog" aria-modal="true" aria-label={d?.name || "العيادة"} onClick={e => e.stopPropagation()} className="es-drawer absolute inset-y-0 left-0 flex w-[min(600px,100vw)] flex-col bg-[var(--page)]">
      <div className="flex items-center gap-2 p-4">
        <div className="min-w-0 flex-1"><b className="block truncate text-[16px] font-semibold text-[var(--ink)]">{d?.name || "…"}</b>{d?.city && <span className="text-[12px] text-[var(--muted)]">{d.city}</span>}</div>
        <button type="button" onClick={onClose} aria-label="إغلاق" className="es-iconbtn"><Icon name="x" size={18} /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-4">
        {!d ? <div className="space-y-3">{[0, 1, 2].map(i => <div key={i} className="es-shimmer h-32 rounded-[24px]" />)}</div> : <>
          {d.doctors.length > 0 && <Section title={`الأطباء (${d.doctors.length})`}>
            <RankTable rows={d.doctors} first={20} cols={[
              { key: "name", label: "الطبيب" }, { key: "classification", label: "التصنيف", num: true },
              { key: "visits", label: "الزيارات", num: true }, { key: "last_visit", label: "آخر زيارة", fmt: v => v ? String(v).slice(5) : "—" },
            ]} />
          </Section>}
          {d.products.length > 0 && <Section title="المنتجات المعروضة">
            <RankTable rows={d.products} cols={[
              { key: "product", label: "المنتج" }, { key: "presented", label: "عرض", num: true },
              { key: "interested", label: "مهتم", num: true }, { key: "sampled", label: "عينات", num: true },
            ]} />
          </Section>}
          {d.recentVisits.length > 0 && <Section title="آخر الزيارات">
            <RankTable rows={d.recentVisits} first={10} cols={[
              { key: "date", label: "التاريخ", fmt: v => String(v).slice(5) }, { key: "doctor", label: "الطبيب" },
              { key: "rep", label: "المندوب" }, { key: "notes", label: "ملاحظات", fmt: v => <span className="line-clamp-2 text-[11.5px]">{String(v || "—")}</span> },
            ]} />
          </Section>}
        </>}
      </div>
    </section>
  </div>;
}

const BAD = "font-medium text-[var(--danger)]", WARN = "font-medium text-[var(--warn)]";
export function MarketView({ d, pick, print }: P<"market">) {
  const [drawer, setDrawer] = useState<string | null>(null);
  return <div className="space-y-4">
    {drawer && <ClinicDrawer clinicId={drawer} onClose={() => setDrawer(null)} />}
    {d.clinics?.length > 0 && <Section print={print} title={`العيادات (${d.clinics.length})`}>
      <RankTable print={print} rows={d.clinics} first={15} onRow={!print ? r => setDrawer(r.clinic_id as string) : undefined} cols={[
        { key: "clinic_name", label: "العيادة" }, { key: "rep_name", label: "المندوب" },
        { key: "sales", label: "المبيعات", num: true, fmt: v => sar(v as number) },
        { key: "units", label: "الوحدات", num: true, fmt: v => n0(v as number) },
        { key: "visits", label: "الزيارات", num: true, fmt: v => (v as number) || "—" },
        { key: "last_visit", label: "آخر زيارة", num: true, fmt: v => v ? String(v).slice(5) : <span className={BAD}>—</span> },
      ]} />
    </Section>}
    <Section print={print} title={`عملاء توقفوا أو قلّلوا طلباتهم (${d.declining.length})`}><RankTable print={print} rows={d.declining} empty="لا يوجد عملاء تتراجع طلباتهم" cols={[{ key: "name", label: "العميل" }, { key: "rep", label: "المندوب", fmt: v => (v as string) || "—" },
      { key: "status", label: "الحالة", fmt: v => v === "stopped" ? <b className={BAD}>متوقف</b> : <b className={WARN}>متراجع</b> }, { key: "days", label: "من آخر طلب", num: true, fmt: v => v === null ? "—" : `${v} يوم` },
      { key: "change", label: "التغيير", num: true, fmt: v => <Delta v={v === null ? null : Math.round(v as number)} /> }, { key: "monthly", label: "متوسطه الشهري", num: true, fmt: v => sar(v as number) },
      ...(!print ? [{ key: "doctor_id" as const, label: "", fmt: (v: unknown) => v ? <Link href={`/doctors/${v}`} className="text-[12px] font-medium text-[var(--accent-text)] hover:underline">افتح</Link> : null }] : [])]} /></Section>
    <Section print={print} title={`حان موعد طلبهم (${d.reorder.length})`}><RankTable print={print} rows={d.reorder} empty="لا توجد عيادات اقترب موعدها" cols={[{ key: "clinic", label: "العيادة" }, { key: "next", label: "الموعد المتوقع" },
      { key: "days_to", label: "بعد", num: true, fmt: v => (v as number) < 0 ? <b className={BAD}>متأخر {-(v as number)} يوم</b> : `${v} يوم` }, { key: "gap", label: "كل", num: true, fmt: v => `${v} يوم` },
      { key: "monthly", label: "متوسطه الشهري", num: true, fmt: v => sar(v as number) }, { key: "top", label: "يطلب" }]} /></Section>
    <Section print={print} title="المدن"><RankTable print={print} rows={d.cities} onRow={pick && !print ? r => pick({ city: r.city }) : undefined} cols={[{ key: "city", label: "المدينة" }, { key: "doctors", label: "أطباء", num: true },
      { key: "coverage", label: "تمت زيارتهم", num: true, fmt: (v, r) => <span>{n0(r.visited as number)} <span className="text-[var(--muted)]">({(v as number | null) ?? 0}%)</span></span> }, { key: "visits", label: "زيارات", num: true },
      { key: "a_unseen", label: "A لم تتم زيارتهم", num: true, fmt: (v, r) => (v as number) ? <b className={BAD}>{v as number}/{r.a as number}</b> : (r.a as number) ? <span className="text-[var(--accent-text)]">مكتمل</span> : "—" },
      { key: "sales", label: "المبيعات", num: true, fmt: v => sar(v as number) }, { key: "sales_delta", label: "التغيير", num: true, fmt: v => <Delta v={v as number | null} /> }]} /></Section>
    <div className="grid gap-4 xl:grid-cols-2">
      <Section print={print} title="في نمو"><Bars rows={d.growing.map(x => ({ label: x.name, value: x.sales, sub: <Delta v={x.delta} /> }))} /></Section>
      <Section print={print} title="عملاء جدد في الفترة"><Bars rows={d.newClients.map(x => ({ label: x.name, value: x.sales }))} /></Section>
    </div>
  </div>;
}

const OBJECTION_AR: Record<string, string> = { price: "السعر", competitor: "منافس", stock: "المخزون", not_tried: "لم يجرّبه", busy: "مشغول", side_effects: "آثار جانبية", no_interest: "غير مهتم", trust: "يحتاج إلى دليل" };

function Step({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="rounded-xl bg-[var(--surface)] p-2"><b className="font-medium tabular-nums text-[var(--ink)]">{children}</b><div className="text-[11.5px] text-[var(--muted)]">{label}</div></div>;
}

export function ProductsView({ d, print }: P<"products">) {
  if (!d.products.length && !d.topSold.length) return <section className="es-card"><p className="py-8 text-center text-sm text-[var(--muted)]">لا توجد بيانات عروض أو مبيعات في الفترة</p></section>;
  const maxP = Math.max(1, ...d.products.map(p => p.presented));
  return <div className="space-y-4">
    {d.products.length > 0 && <Section print={print} title="قمع المنتجات: عرض ثم اهتمام ثم عينة ثم بيع">
      <div className="space-y-3">{d.products.map(p => <div key={p.product} className="rounded-2xl bg-[var(--surface-2)] p-3">
        <div className="mb-2 flex items-baseline justify-between gap-2"><b className="text-[14px] font-medium text-[var(--ink)]" dir="auto">{p.product}</b><span className="text-[11.5px] text-[var(--muted)]">{p.doctors} طبيب · {p.reps} مندوب</span></div>
        <div className="es-track mb-3 !bg-[var(--surface)]"><i style={{ width: `${p.presented / maxP * 100}%` }} title={`عرض: ${p.presented}`} /></div>
        <div className="grid grid-cols-2 gap-2 text-center text-[12.5px] sm:grid-cols-5">
          <Step label="عرض">{n0(p.presented)}</Step>
          <Step label="مهتم">{n0(p.interested)} <span className="font-normal text-[var(--muted)]">({p.interest_pct}%)</span></Step>
          <Step label="عينة">{n0(p.sample_units)}</Step>
          <Step label="مبيعات">{sar(p.sales)}</Step>
          <Step label="تحويل"><span className={p.conversion !== null ? (p.conversion >= 50 ? "text-[var(--accent-text)]" : p.conversion >= 20 ? "text-[var(--warn)]" : "text-[var(--danger)]") : "text-[var(--muted)]"}>{p.conversion !== null ? `${p.conversion}%` : "—"}</span></Step>
        </div>
        {p.not_interested > 0 && <div className="mt-2 text-[11.5px] text-[var(--danger)]">{p.not_interested} غير مهتم ({Math.round(p.not_interested / p.presented * 100)}%)</div>}
      </div>)}</div>
    </Section>}
    {d.objections.length > 0 && <Section print={print} title="الاعتراضات الأكثر تكرارًا">
      <Bars money={false} rows={d.objections.map(o => ({ label: OBJECTION_AR[o.key] || o.key, value: o.count }))} />
    </Section>}
    {d.topSold.length > 0 && <Section print={print} title="أصناف بِيعت دون عرضها">
      <RankTable print={print} rows={d.topSold} cols={[{ key: "item", label: "الصنف" }, { key: "sales", label: "المبيعات", num: true, fmt: v => sar(v as number) }, { key: "qty", label: "الكمية", num: true, fmt: v => n0(v as number) }]} />
    </Section>}
  </div>;
}
