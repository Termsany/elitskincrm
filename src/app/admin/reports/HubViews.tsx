"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { HubData, Kpi, Tone } from "@/lib/report-hub";

/** The five decision reports, used on screen and (with print) in the PDF pages — same look, all rows when printed. */
export type Pick = (p: { repId?: string; city?: string; view?: string }) => void;
type P<K extends keyof HubData> = { d: HubData[K]; pick?: Pick; print?: boolean };

const n0 = (n: number | null | undefined) => n === null || n === undefined ? "—" : Math.round(n).toLocaleString("en-US");
export const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `${n0(n)} ر.س`;
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const TONE: Record<Tone, string> = { good: "text-emerald-700", warn: "text-amber-700", bad: "text-red-600", info: "text-[var(--navy)]" };
const BAR: Record<Tone, string> = { good: "#1aa865", warn: "#e99608", bad: "#c92f36", info: "#3b90e8" };

export function Delta({ v, invert = false }: { v: number | null | undefined; invert?: boolean }) {
  if (v === null || v === undefined) return <span className="text-[11px] text-[var(--muted)]">—</span>;
  const up = v >= 0, good = invert ? !up : up;
  return <span className={`whitespace-nowrap text-[11px] font-bold ${v === 0 ? "text-[var(--muted)]" : good ? "text-emerald-600" : "text-red-600"}`}>{v === 0 ? "=" : up ? "▲" : "▼"} {Math.abs(v)}%</span>;
}

function Section({ title, right, children, print }: { title: string; right?: React.ReactNode; children: React.ReactNode; print?: boolean }) {
  return <section className={`rounded-[22px] border border-[var(--border)] bg-white p-4 ${print ? "break-inside-avoid-page" : "shadow-sm"}`}>
    <div className="mb-3 flex flex-wrap items-center gap-2"><h3 className="text-[15px] font-extrabold text-[var(--navy)]">{title}</h3><div className="mr-auto">{right}</div></div>{children}</section>;
}

export function KpiTile({ k, onClick }: { k: Kpi; onClick?: () => void }) {
  const v = k.unit === "sar" ? sar(k.value) : k.unit === "pct" ? `${k.value}%` : n0(k.value);
  const d = k.prev ? Math.round((k.value - k.prev) / Math.abs(k.prev) * 100) : null;
  const p = k.target ? Math.min(100, Math.round(k.value / k.target * 100)) : null;
  const Tag = onClick ? "button" : "div";
  return <Tag type={onClick ? "button" : undefined} onClick={onClick} className="rounded-[20px] border border-[var(--border)] bg-white p-3.5 text-right shadow-sm transition hover:border-[var(--sky)]">
    <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--muted)]"><span>{k.label}</span>{k.prev !== null && <Delta v={d} />}</div>
    <div className={`mt-1 text-[22px] font-black leading-tight ${TONE[k.tone]}`}>{v}</div>
    {p !== null && k.unit !== "pct" && k.id !== "score" ? <div className="mt-2"><div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg)]"><div className="h-full rounded-full" style={{ width: `${p}%`, background: BAR[k.tone] }} /></div>
      <div className="mt-1 text-[10.5px] text-[var(--muted)]">{p}% من {k.unit === "sar" ? sar(k.target) : n0(k.target)}</div></div>
      : k.prev !== null ? <div className="mt-1 text-[10.5px] text-[var(--muted)]">الفترة السابقة {k.unit === "sar" ? sar(k.prev) : n0(k.prev)}</div> : null}
  </Tag>;
}

/** Monthly bars (sales) with an optional line (net profit). */
/** Horizontal bars for a ranked list. */
export function Bars({ rows, onPick, money = true }: { rows: Array<{ label: string; value: number; sub?: React.ReactNode; key?: string }>; onPick?: (k: string) => void; money?: boolean }) {
  const max = Math.max(1, ...rows.map(r => Math.abs(r.value)));
  return <ul className="space-y-2">{rows.map(r => <li key={r.key || r.label}>
    <button type="button" disabled={!onPick} onClick={() => onPick?.(r.key || r.label)} className="w-full text-right disabled:cursor-default">
      <div className="flex items-baseline justify-between gap-2 text-[13px]"><span className="truncate font-bold" dir="auto">{r.label}</span><span className="shrink-0 font-extrabold text-[var(--navy)]">{money ? sar(r.value) : n0(r.value)} {r.sub}</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-[var(--bg)]"><div className="h-full rounded-full bg-teal-500/80" style={{ width: `${Math.abs(r.value) / max * 100}%` }} /></div>
    </button></li>)}</ul>;
}

type Col<T> = { key: keyof T & string; label: string; fmt?: (v: T[keyof T], r: T) => React.ReactNode; num?: boolean };
/** Sortable table; on screen shows the first rows with "show all", printed shows everything. */
export function RankTable<T extends Record<string, unknown>>({ rows, cols, onRow, print, first = 12, empty = "لا توجد بيانات" }: { rows: T[]; cols: Array<Col<T>>; onRow?: (r: T) => void; print?: boolean; first?: number; empty?: string }) {
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null); const [all, setAll] = useState(false);
  const list = useMemo(() => !sort ? rows : [...rows].sort((a, b) => { const x = a[sort.k], y = b[sort.k]; return (typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "ar")) * sort.dir; }), [rows, sort]);
  if (!rows.length) return <p className="py-5 text-center text-sm text-[var(--muted)]">{empty}</p>;
  const shown = print || all ? list : list.slice(0, first);
  return <div className="overflow-x-auto"><table className="w-full text-[13px]">
    <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]">{cols.map(c => <th key={c.key} className={`whitespace-nowrap p-2 font-bold ${c.num ? "text-center" : "text-right"}`}>
      {print ? c.label : <button type="button" onClick={() => setSort(s => ({ k: c.key, dir: s?.k === c.key && s.dir === -1 ? 1 : -1 }))} className="font-bold">{c.label}{sort?.k === c.key ? (sort.dir === -1 ? " ▾" : " ▴") : ""}</button>}</th>)}</tr></thead>
    <tbody className="divide-y divide-[var(--border)]">{shown.map((r, i) => <tr key={i} onClick={onRow ? () => onRow(r) : undefined} className={onRow && !print ? "cursor-pointer hover:bg-[var(--bg)]" : ""}>
      {cols.map(c => <td key={c.key} className={`p-2 ${c.num ? "text-center tabular-nums" : ""}`} dir={c.num ? undefined : "auto"}>{c.fmt ? c.fmt(r[c.key], r) : (r[c.key] as React.ReactNode) ?? "—"}</td>)}</tr>)}</tbody>
  </table>{!print && list.length > first && <button type="button" onClick={() => setAll(x => !x)} className="mt-2 w-full rounded-xl bg-[var(--bg)] py-2 text-xs font-bold text-[var(--navy)]">{all ? "عرض أقل" : `كل الصفوف (${list.length})`}</button>}</div>;
}

export function SummaryView({ d, pick, print }: P<"summary">) {
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">{d.kpis.map(k => <KpiTile key={k.id} k={k} onClick={pick && !print ? () => pick({ view: k.view }) : undefined} />)}</div>
    <Section print={print} title="بحاجة إلى قرارك" right={d.more ? <span className="text-[11px] text-[var(--muted)]">+{d.more} آخرون</span> : null}>
      {!d.decisions.length ? <p className="py-4 text-center text-sm text-emerald-700">✓ لا يوجد ما هو عاجل</p> : <ol className="space-y-2">{d.decisions.map((x, i) => <li key={i}>
        <Link href={x.href} className={`flex items-start gap-3 rounded-2xl border p-3 transition hover:shadow-sm ${x.level === "danger" ? "border-red-200 bg-red-50/60" : "border-amber-200 bg-amber-50/60"}`}>
          <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black text-white ${x.level === "danger" ? "bg-red-600" : "bg-amber-500"}`}>{i + 1}</span>
          <span className="min-w-0 flex-1"><b className="block text-[14px] text-[var(--ink)]" dir="auto">{x.text}</b>{x.detail && <span className="text-[12px] text-[var(--muted)]" dir="auto">{x.detail}</span>}
            {(x.assignee || x.action) && <span className="mt-1 flex flex-wrap gap-1.5 text-[11px]">{x.assignee && <span className="rounded-full bg-[var(--navy)]/10 px-2 py-0.5 font-bold text-[var(--navy)]">{x.assignee}</span>}{x.action && <span className="text-[var(--muted)]">{x.action}</span>}</span>}
          </span>
          {!print && <span className="shrink-0 self-center text-xs font-bold text-teal-700">افتح ←</span>}
        </Link></li>)}</ol>}
    </Section>
  </div>;
}

function RepCard({ r, month }: { month: string; r: { id: string; name: string; product: string | null; score: number | null; prev_score: number | null; sales: number; target: number; sales_pct: number | null; visits: number; planned: number; plan_done: number; plan_pct: number | null; a: string; quality: number | null; cancelled: number; idle: number; expenses: number; samples: number; rep_expenses: number; roi: number | null; weakest: string | null } }) {
  const tone = (s: number | null) => s === null ? "" : s >= 80 ? "text-emerald-700" : s >= 60 ? "text-amber-700" : "text-red-600";
  const pc = (v: number | null) => v === null ? "—" : <span className={tone(v)}>{v}%</span>;
  const effortCost = r.rep_expenses + r.expenses;
  const stat = (label: string, val: React.ReactNode, sub?: string) => <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3"><div className="text-[11px] text-[var(--muted)]">{label}</div><div className="mt-0.5 text-lg font-black text-[var(--navy)]">{val}</div>{sub && <div className="text-[10.5px] text-[var(--muted)]">{sub}</div>}</div>;
  return <div className="space-y-3 rounded-[22px] border border-[var(--border)] bg-white p-4 shadow-sm">
    <div className="flex items-center gap-3">
      <div className={`grid h-12 w-12 place-items-center rounded-2xl text-xl font-black text-white ${(r.score ?? 0) >= 80 ? "bg-emerald-600" : (r.score ?? 0) >= 60 ? "bg-amber-500" : "bg-red-500"}`}>{r.score ?? "—"}</div>
      <div><b className="text-[var(--navy)]" dir="auto">{r.name}</b>{r.product && <div className="text-[11px] text-[var(--muted)]">{r.product}</div>}</div>
      <div className="ml-10 mr-auto flex items-center gap-2">{r.prev_score !== null && r.score !== null && <Delta v={r.score - r.prev_score} />}
        <Link href={`/reports/monthly?rep=${r.id}&month=${month}`} className="rounded-xl border border-[var(--border)] bg-white px-3 py-1.5 text-[11.5px] font-bold text-[var(--navy)] hover:bg-[var(--sky-light)]">📄 التقرير الشهري</Link></div>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {stat("المبيعات", sar(r.sales), r.target ? `${r.sales_pct ?? 0}% من ${sar(r.target)}` : undefined)}
      {stat("الزيارات", n0(r.visits), `${r.plan_done}/${r.planned} خطة ${pc(r.plan_pct)}`)}
      {stat("تغطية A", r.a)}
      {stat("الجودة", pc(r.quality), r.weakest ? `أضعف: ${r.weakest}` : undefined)}
    </div>
    <div className="grid grid-cols-3 gap-2">
      {stat("العينات", `${n0(r.samples)} وحدة`)}
      {stat("المصاريف", sar(effortCost), `${sar(r.rep_expenses)} مصاريف + ${sar(r.expenses)} عهد`)}
      {stat("العائد ROI", r.roi !== null ? `${r.roi}x` : "—", r.roi !== null ? `كل ريال تكلفة = ${r.roi} ريال مبيعات` : "لا توجد تكلفة")}
    </div>
    <div className="grid grid-cols-2 gap-2 text-center text-[12px]">
      <div className="rounded-xl bg-red-50 p-2"><b className="text-red-600">{r.cancelled}</b><div className="text-[var(--muted)]">إلغاء</div></div>
      <div className="rounded-xl bg-amber-50 p-2"><b className="text-amber-700">{r.idle}</b><div className="text-[var(--muted)]">أيام بلا زيارات</div></div>
    </div>
  </div>;
}

export function RepsView({ d, pick, print }: P<"reps">) {
  const [cmp, setCmp] = useState<string[]>([]);
  const [card, setCard] = useState<string | null>(null);
  const pair = d.rows.filter(r => cmp.includes(r.id));
  const cardRow = d.rows.find(r => r.id === card);
  const tone = (s: number | null) => s === null ? "" : s >= 80 ? "text-emerald-700" : s >= 60 ? "text-amber-700" : "text-red-600";
  const pc = (v: number | null) => v === null ? "—" : <span className={tone(v)}>{v}%</span>;
  return <div className="space-y-4">
    {cardRow && !print && <div className="relative"><button type="button" onClick={() => setCard(null)} className="absolute left-2 top-2 z-10 grid h-8 w-8 place-items-center rounded-full bg-[var(--bg)] text-sm font-bold">✕</button><RepCard r={cardRow} month={d.month} /></div>}
    {pair.length === 2 && !print && <Section title="مقارنة" right={<button type="button" onClick={() => setCmp([])} className="text-xs font-bold text-[var(--muted)]">✕</button>}>
      <table className="w-full text-[13px]"><thead><tr className="text-[11px] text-[var(--muted)]"><th className="p-2 text-right" />{pair.map(r => <th key={r.id} className="p-2 text-center text-[var(--navy)]" dir="auto">{r.name}</th>)}</tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{([["التقييم", (r: typeof pair[0]) => r.score ?? "—"], ["المبيعات", r => sar(r.sales)], ["من الهدف", r => pc(r.sales_pct)], ["الزيارات", r => n0(r.visits)], ["الالتزام بالخطة", r => pc(r.plan_pct)],
          ["تغطية A", r => r.a], ["جودة الزيارات", r => pc(r.quality)], ["العينات", r => n0(r.samples)], ["المصاريف", r => sar(r.rep_expenses)],
          ["العائد ROI", r => r.roi !== null ? `${r.roi}x` : "—"], ["إلغاءات", r => r.cancelled], ["أيام بلا زيارات", r => r.idle]] as Array<[string, (r: typeof pair[0]) => React.ReactNode]>).map(([l, f]) =>
          <tr key={l}><td className="p-2 text-[12px] text-[var(--muted)]">{l}</td>{pair.map(r => <td key={r.id} className="p-2 text-center font-bold">{f(r)}</td>)}</tr>)}</tbody></table>
    </Section>}
    <Section print={print} title={`المناديب · تقييم ${d.month}`} right={!print ? <span className="text-[11px] text-[var(--muted)]">{cmp.length === 1 ? "اختر مندوبًا آخر للمقارنة" : "حدّد اثنين للمقارنة · اضغط على المندوب لعرض بطاقته"}</span> : null}>
      <RankTable print={print} rows={d.rows.map(r => ({ ...r, pick: r.id }))} onRow={!print ? r => setCard(c => c === r.id ? null : r.id) : undefined} first={50} cols={[
        ...(!print ? [{ key: "pick" as const, label: "", fmt: (v: unknown) => <input type="checkbox" aria-label="قارن" checked={cmp.includes(String(v))} onClick={e => e.stopPropagation()} onChange={() => setCmp(c => c.includes(String(v)) ? c.filter(x => x !== v) : [...c.slice(-1), String(v)])} /> }] : []),
        { key: "name", label: "المندوب" }, { key: "score", label: "التقييم", num: true, fmt: (v, r) => <span><b className={`text-[15px] ${tone(v as number | null)}`}>{(v as number | null) ?? "—"}</b>{r.prev_score !== null && v !== null ? <span className="mr-1"><Delta v={(v as number) - (r.prev_score as number)} /></span> : null}</span> },
        { key: "sales", label: "المبيعات", num: true, fmt: v => sar(v as number) }, { key: "sales_pct", label: "الهدف", num: true, fmt: v => pc(v as number | null) },
        { key: "visits", label: "الزيارات", num: true, fmt: (v, r) => <span>{n0(v as number)} <Delta v={r.visits_prev ? Math.round(((v as number) - (r.visits_prev as number)) / (r.visits_prev as number) * 100) : null} /></span> },
        { key: "plan_pct", label: "الخطة", num: true, fmt: v => pc(v as number | null) }, { key: "a", label: "A", num: true },
        { key: "roi", label: "ROI", num: true, fmt: v => (v as number | null) !== null ? <b className={(v as number) < 3 ? "text-red-600" : (v as number) < 6 ? "text-amber-700" : "text-emerald-700"}>{v as number}x</b> : "—" },
        { key: "quality", label: "الجودة", num: true, fmt: v => pc(v as number | null) },
        { key: "weakest", label: "أضعف بند", fmt: v => (v as string) || "—" }]} />
    </Section>
  </div>;
}

function ClinicDrawer({ clinicId, onClose }: { clinicId: string; onClose: () => void }) {
  const [d, setD] = useState<{ name: string; city: string; doctors: Array<{ name: string; classification: string; visits: number; last_visit: string | null }>; products: Array<{ product: string; presented: number; interested: number; sampled: number }>; recentVisits: Array<{ date: string; doctor: string; rep: string; status: string; notes: string }> } | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/reports/clinic?id=${clinicId}`).then(r => r.ok ? r.json() : null).catch(() => null);
    if (r) setD(r);
  }, [clinicId]);
  useEffect(() => { void load(); }, [load]);
  return <div className="fixed inset-0 z-[60] bg-[var(--navy)]/25 backdrop-blur-[2px]" onClick={onClose}>
    <section dir="rtl" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()} className="absolute inset-y-0 left-0 flex w-[min(600px,100vw)] flex-col bg-[var(--bg)] shadow-2xl">
      <div className="flex items-center gap-2 border-b border-[var(--border)] bg-white p-3">
        <b className="text-[var(--navy)]">{d?.name || "..."}</b>{d?.city && <span className="text-[12px] text-[var(--muted)]">{d.city}</span>}
        <button type="button" onClick={onClose} aria-label="إغلاق" className="mr-auto grid h-9 w-9 place-items-center rounded-full bg-[var(--bg)]">✕</button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {!d ? <div className="py-10 text-center text-sm text-[var(--muted)]">جاري التحميل...</div> : <>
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
              { key: "rep", label: "المندوب" }, { key: "notes", label: "ملاحظات", fmt: v => <span className="line-clamp-2 text-[11px]">{String(v || "—")}</span> },
            ]} />
          </Section>}
        </>}
      </div>
    </section>
  </div>;
}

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
        { key: "last_visit", label: "آخر زيارة", num: true, fmt: v => v ? String(v).slice(5) : <span className="text-red-600">—</span> },
      ]} />
    </Section>}
    <Section print={print} title={`عملاء توقفوا أو قلّلوا طلباتهم (${d.declining.length})`}><RankTable print={print} rows={d.declining} empty="✓ لا يوجد عملاء تتراجع طلباتهم" cols={[{ key: "name", label: "العميل" }, { key: "rep", label: "المندوب", fmt: v => (v as string) || "—" },
      { key: "status", label: "الحالة", fmt: v => v === "stopped" ? <b className="text-red-600">متوقف</b> : <b className="text-amber-700">متراجع</b> }, { key: "days", label: "من آخر طلب", num: true, fmt: v => v === null ? "—" : `${v} يوم` },
      { key: "change", label: "التغيير", num: true, fmt: v => <Delta v={v === null ? null : Math.round(v as number)} /> }, { key: "monthly", label: "متوسطه الشهري", num: true, fmt: v => sar(v as number) },
      ...(!print ? [{ key: "doctor_id" as const, label: "", fmt: (v: unknown) => v ? <Link href={`/doctors/${v}`} className="text-xs font-bold text-teal-700">افتح</Link> : null }] : [])]} /></Section>
    <Section print={print} title={`حان موعد طلبهم (${d.reorder.length})`}><RankTable print={print} rows={d.reorder} empty="لا توجد عيادات اقترب موعدها" cols={[{ key: "clinic", label: "العيادة" }, { key: "next", label: "الموعد المتوقع" },
      { key: "days_to", label: "بعد", num: true, fmt: v => (v as number) < 0 ? <b className="text-red-600">متأخر {-(v as number)} يوم</b> : `${v} يوم` }, { key: "gap", label: "كل", num: true, fmt: v => `${v} يوم` },
      { key: "monthly", label: "متوسطه الشهري", num: true, fmt: v => sar(v as number) }, { key: "top", label: "يطلب" }]} /></Section>
    <Section print={print} title="المدن"><RankTable print={print} rows={d.cities} onRow={pick && !print ? r => pick({ city: r.city }) : undefined} cols={[{ key: "city", label: "المدينة" }, { key: "doctors", label: "أطباء", num: true },
      { key: "coverage", label: "تمت زيارتهم", num: true, fmt: (v, r) => <span>{n0(r.visited as number)} <span className="text-[var(--muted)]">({(v as number | null) ?? 0}%)</span></span> }, { key: "visits", label: "زيارات", num: true },
      { key: "a_unseen", label: "A لم تتم زيارتهم", num: true, fmt: (v, r) => (v as number) ? <b className="text-red-600">{v as number}/{r.a as number}</b> : (r.a as number) ? "✓" : "—" },
      { key: "sales", label: "المبيعات", num: true, fmt: v => sar(v as number) }, { key: "sales_delta", label: "التغيير", num: true, fmt: v => <Delta v={v as number | null} /> }]} /></Section>
    <div className="grid gap-4 xl:grid-cols-2">
      <Section print={print} title="في نمو"><Bars rows={d.growing.map(x => ({ label: x.name, value: x.sales, sub: <Delta v={x.delta} /> }))} /></Section>
      <Section print={print} title="عملاء جدد في الفترة"><Bars rows={d.newClients.map(x => ({ label: x.name, value: x.sales }))} /></Section>
    </div>
  </div>;
}

const OBJECTION_AR: Record<string, string> = { price: "السعر", competitor: "منافس", stock: "المخزون", not_tried: "لم يجرّبه", busy: "مشغول", side_effects: "آثار جانبية", no_interest: "غير مهتم", trust: "يحتاج إلى دليل" };

export function ProductsView({ d, print }: P<"products">) {
  if (!d.products.length && !d.topSold.length) return <p className="py-10 text-center text-sm text-[var(--muted)]">لا توجد بيانات عروض أو مبيعات في الفترة</p>;
  const maxP = Math.max(1, ...d.products.map(p => p.presented));
  return <div className="space-y-4">
    {d.products.length > 0 && <Section print={print} title="قمع المنتجات: عرض → اهتمام → عينة → بيع">
      <div className="space-y-3">{d.products.map(p => <div key={p.product} className="rounded-2xl border border-[var(--border)] p-3">
        <div className="mb-2 flex items-baseline justify-between gap-2"><b className="text-[14px] text-[var(--navy)]" dir="auto">{p.product}</b><span className="text-[11px] text-[var(--muted)]">{p.doctors} طبيب · {p.reps} مندوب</span></div>
        <div className="mb-2 flex h-3 overflow-hidden rounded-full bg-[var(--bg)]">
          <div className="h-full bg-sky-400" style={{ width: `${p.presented / maxP * 100}%` }} title={`عرض: ${p.presented}`} />
        </div>
        <div className="grid grid-cols-2 gap-2 text-center text-[12px] sm:grid-cols-5">
          <div className="rounded-xl bg-sky-50 p-2"><b className="text-sky-700">{n0(p.presented)}</b><div className="text-[var(--muted)]">عرض</div></div>
          <div className="rounded-xl bg-emerald-50 p-2"><b className="text-emerald-700">{n0(p.interested)}</b> <span className="text-[var(--muted)]">({p.interest_pct}%)</span><div className="text-[var(--muted)]">مهتم</div></div>
          <div className="rounded-xl bg-amber-50 p-2"><b className="text-amber-700">{n0(p.sample_units)}</b><div className="text-[var(--muted)]">عينة</div></div>
          <div className="rounded-xl bg-teal-50 p-2"><b className="text-teal-700">{sar(p.sales)}</b><div className="text-[var(--muted)]">مبيعات</div></div>
          <div className="rounded-xl bg-purple-50 p-2"><b className={p.conversion !== null ? (p.conversion >= 50 ? "text-emerald-700" : p.conversion >= 20 ? "text-amber-700" : "text-red-600") : "text-[var(--muted)]"}>{p.conversion !== null ? `${p.conversion}%` : "—"}</b><div className="text-[var(--muted)]">تحويل</div></div>
        </div>
        {p.not_interested > 0 && <div className="mt-1 text-[11px] text-red-600">{p.not_interested} غير مهتم ({Math.round(p.not_interested / p.presented * 100)}%)</div>}
      </div>)}</div>
    </Section>}
    {d.objections.length > 0 && <Section print={print} title="الاعتراضات الأكثر تكرارًا">
      <Bars money={false} rows={d.objections.map(o => ({ label: OBJECTION_AR[o.key] || o.key, value: o.count }))} />
    </Section>}
    {d.topSold.length > 0 && <Section print={print} title="أصناف بِيعت دون عرضها (بدون تفعيل)">
      <RankTable print={print} rows={d.topSold} cols={[{ key: "item", label: "الصنف" }, { key: "sales", label: "المبيعات", num: true, fmt: v => sar(v as number) }, { key: "qty", label: "الكمية", num: true, fmt: v => n0(v as number) }]} />
    </Section>}
  </div>;
}

