"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { L, num } from "@/lib/fmt";
import { api } from "@/lib/api";
import { daysSince, NO_SALE_DAYS, NO_SALE_VISITS } from "@/lib/home-core";
import { OUTCOME_AR, type OutcomeId } from "@/lib/visit-outcome";
import { SAMPLE_AR } from "@/lib/sample-core";
import { riyadhToday } from "@/lib/riyadh-day";
import type { CardDetail, CardDoctor, DoctorsDetail, PlanDetail, PlanRow, SamplesDetail, TasksDetail, TodayDetail } from "@/lib/home-cards";
import { Icon } from "@/components/Icon";
import type { RepToday } from "./HomeTop";

/* What each card of the home opens: the names behind its figures, each leading to its page. */

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(L, { day: "numeric", month: "long" });
const muted = "text-[13.5px] leading-6 text-[var(--ink-soft)]";
const more = "mt-2 inline-flex min-h-11 items-center text-[14px] font-semibold text-[var(--accent-text)]";
const H = ({ children }: { children: React.ReactNode }) => <h3 className="mb-1 mt-5 text-[15px] font-semibold text-[var(--ink)] first:mt-0">{children}</h3>;
const None = ({ children }: { children: React.ReactNode }) => <p className="py-6 text-center text-[14px] text-[var(--ink-soft)]">{children}</p>;
const Bar = ({ pct, color = "var(--accent-strong)" }: { pct: number; color?: string }) => <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--surface-3)]"><div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} /></div>;

/** Loads one card's lists when it opens. */
function Load<T>({ card, children }: { card: CardDetail; children: (d: T) => React.ReactNode }) {
  const [d, setD] = useState<T | null>(null); const [err, setErr] = useState("");
  const load = useCallback(async () => { setErr(""); const r = await api<T>(`/api/admin/home-cards?detail=${card}`); if (r.ok) setD(r.data); else setErr(r.error); }, [card]);
  useEffect(() => { void load(); }, [load]);
  if (d) return <>{children(d)}</>;
  return err ? <div className="py-6 text-center"><p className="text-[14px]">{err}</p><button type="button" onClick={() => void load()} className="es-btn-soft mt-3">إعادة المحاولة</button></div>
    : <div className="space-y-2 py-2" aria-busy="true">{[0, 1, 2, 3].map(i => <div key={i} className="h-14 animate-pulse rounded-2xl bg-[var(--surface-2)]" />)}</div>;
}

function Tabs<K extends string>({ tabs, on, set }: { tabs: Array<[K, string, number]>; on: K; set: (k: K) => void }) {
  return <div role="group" className={`mb-3 grid grid-cols-2 gap-1.5 ${tabs.length > 3 ? "sm:grid-cols-4" : ""}`}>{tabs.map(([k, label, n]) => <button key={k} type="button" aria-pressed={on === k} onClick={() => set(k)}
    className={`min-h-11 rounded-[14px] px-2 text-[13.5px] font-medium transition ${on === k ? "bg-[var(--navy)] text-white" : "bg-[var(--surface-2)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"}`}>{label} <b className="font-semibold tabular-nums">{num(n)}</b></button>)}</div>;
}

/** A long list opens forty at a time. */
function List<T extends { id: string }>({ rows, empty, row }: { rows: T[]; empty: string; row: (x: T) => React.ReactNode }) {
  const [n, setN] = useState(40);
  if (!rows.length) return <None>{empty}</None>;
  return <><ul className="divide-y divide-[var(--border)]">{rows.slice(0, n).map(x => <li key={x.id}>{row(x)}</li>)}</ul>
    {rows.length > n && <button type="button" onClick={() => setN(n + 40)} className="es-btn-soft mt-2 w-full">عرض المزيد ({num(rows.length - n)})</button>}</>;
}

/* ───────── «اليوم» ───────── */
export function TodayDetails({ team }: { team: RepToday[] }) {
  if (!team.length) return <None>لا مناديب نشطين</None>;
  return <Load<TodayDetail> card="today">{d => <div className="space-y-3">
    {team.map(t => { const visits = d.visits.filter(v => v.rep_id === t.rep_id), left = d.left.filter(v => v.rep_id === t.rep_id);
      return <section key={t.rep_id} className="rounded-[20px] bg-[var(--surface-2)] p-3.5">
        <div className="flex items-center justify-between gap-3"><Link href={`/admin/reps/${t.rep_id}`} className="flex min-h-11 min-w-0 flex-col justify-center"><b className="truncate text-[16px] font-semibold text-[var(--ink)]">{t.rep_name}</b>
          <span className={`text-[13.5px] ${t.state === "idle" ? "font-medium text-[var(--warn)]" : "text-[var(--ink-soft)]"}`}>{t.startedAt ? <>بدأ <span dir="ltr">{t.startedAt}</span>{t.lastAt && t.lastAt !== t.startedAt && <> · آخر نشاط <span dir="ltr">{t.lastAt}</span></>}</> : t.state === "off" ? "إجازة أو عمل مكتبي" : "لم يبدأ بعد"}{t.openCheckins > 0 && ` · ${t.openCheckins} حضور بلا زيارة`}</span></Link>
          <span className="shrink-0 text-[15px] font-semibold tabular-nums text-[var(--ink)]">{t.planned ? `${t.done} من ${t.planned}` : `الزيارات: ${t.visits}`}</span></div>
        {t.planned > 0 && <Bar pct={t.done / t.planned * 100} />}
        {visits.length > 0 && <ul className="mt-2 divide-y divide-[var(--border)]">{visits.map(v => <li key={v.id}><Link href={`/visits?visit=${v.id}`} className="flex min-h-12 items-center gap-3 py-2">
          <span className="shrink-0 text-[13.5px] tabular-nums text-[var(--ink-soft)]" dir="ltr">{v.hm}</span><span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium text-[var(--ink)]" dir="auto">{v.doctor}</span><span className="block truncate text-[13px] text-[var(--ink-soft)]" dir="auto">{v.clinic}</span></span>
          <span className="shrink-0 text-left text-[13px] text-[var(--ink-soft)]">{v.outcome ? OUTCOME_AR[v.outcome as OutcomeId] ?? "" : v.done ? "تمت" : "لم تتم"}{v.follow_up && <span className="block">متابعة {day(v.follow_up)}</span>}</span></Link></li>)}</ul>}
        {left.length > 0 && <p className={`mt-2 ${muted}`}><b className="font-semibold text-[var(--ink)]">لم يزرهم بعد:</b> {left.map(x => x.doctor).join("، ")}</p>}
      </section>; })}
    <Link href="/visits?tab=today" className={more}>صفحة الزيارات ‹</Link>
  </div>}</Load>;
}

/* ───────── «الأطباء» ───────── */
/** How much of each class was visited this month. */
function ByClass({ d }: { d: DoctorsDetail }) {
  const rows = ["A", "B", "C"].map(cls => { const seen = d.seen.filter(x => x.cls === cls).length; return { cls, seen, total: seen + d.missed.filter(x => x.cls === cls).length }; }).filter(r => r.total > 0);
  if (!rows.length) return null;
  return <div className="mb-3 rounded-[20px] bg-[var(--surface-2)] p-3.5"><div className="grid grid-cols-3 gap-3">{rows.map(r => <div key={r.cls} className="min-w-0"><b className="text-[14px] font-semibold text-[var(--ink)]">فئة {r.cls}</b><div className="text-[13.5px] tabular-nums text-[var(--ink-soft)]">{r.seen} من {r.total}</div><Bar pct={r.seen / r.total * 100} color="var(--navy)" /></div>)}</div>
    <Link href="/plans?tab=coverage" className="mt-1 inline-flex min-h-11 items-center text-[14px] font-semibold text-[var(--accent-text)]">صفحة التغطية ‹</Link></div>;
}
type DocTab = "seen" | "missed" | "lateA" | "noSale";
export function DoctorsDetails({ owner }: { owner: boolean }) {
  const [tab, setTab] = useState<DocTab>("seen"); const today = riyadhToday();
  const ago = (d: CardDoctor) => { if (!d.last) return "لم يُزر من قبل"; const n = daysSince(d.last, today); return n === 0 ? "آخر زيارة اليوم" : n === 1 ? "آخر زيارة أمس" : `آخر زيارة منذ ${n} ${n <= 10 ? "أيام" : "يومًا"}`; };
  return <Load<DoctorsDetail> card="doctors">{d => <>
    <ByClass d={d} />
    <Tabs<DocTab> on={tab} set={setTab} tabs={[["seen", "زيروا", d.seen.length], ["missed", "لم يُزاروا", d.missed.length], ["lateA", "فئة A\u200F متأخرون", d.lateA.length], ["noSale", "زيارات بلا بيع", d.noSale.length]]} />
    <p className={muted}>{tab === "seen" ? "أطباء زارهم أي مندوب هذا الشهر، الأكثر زيارة أولًا." : tab === "missed" ? "أطباء لم يزرهم أحد هذا الشهر، فئة A\u200F أولًا." : tab === "lateA" ? "أطباء فئة A\u200F لم يزرهم أحد منذ 14 يومًا أو أكثر." : `${NO_SALE_VISITS} زيارات أو أكثر خلال ${NO_SALE_DAYS} يومًا، دون فاتورة للعيادة في المدة نفسها.`}</p>
    <List key={tab} rows={d[tab]} empty={tab === "seen" ? "لم تُسجّل زيارات هذا الشهر" : tab === "missed" ? "زير الأطباء كلهم هذا الشهر" : tab === "lateA" ? "لا يوجد أطباء متأخرون من فئة A\u200F" : "لا يوجد أطباء بزيارات متكررة دون بيع"} row={x => { const n = tab === "noSale" ? x.visits : tab === "seen" ? x.month : null; return <Link href={`/doctors/${x.id}`} className="flex items-center gap-3 py-3">
      <span className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-xl bg-[color-mix(in_oklab,var(--navy)_14%,var(--surface))] font-semibold text-[var(--navy)]">{x.cls ?? "–"}</span>
      <span className="min-w-0 flex-1"><b className="block truncate text-[16px] font-semibold text-[var(--ink)]" dir="auto">{x.name}</b><span className="block truncate text-[13.5px] text-[var(--ink-soft)]">{[x.clinic, x.city].filter(Boolean).join(" · ") || "بلا عيادة"}</span><span className="block truncate text-[13.5px] text-[var(--ink-soft)]">{tab === "seen" || tab === "noSale" ? x.reps : ago(x)}</span></span>
      {n !== null && <span className="shrink-0 text-center"><b className={`block text-[20px] font-semibold leading-6 tabular-nums ${tab === "noSale" ? "text-[var(--warn)]" : "text-[var(--ink)]"}`}>{n}</b><span className="text-[13px] text-[var(--ink-soft)]">{n >= 3 && n <= 10 ? "زيارات" : "زيارة"}</span></span>}
      <Icon name="chevron-left" size={18} className="shrink-0 text-[var(--muted)]" /></Link>; }} />
    {tab === "noSale" && d.unlinked.length > 0 && <details className="mt-3 rounded-2xl bg-[var(--gold-soft)] px-3.5 py-3 text-[#5c4618]"><summary className="cursor-pointer text-[14.5px] font-semibold">عيادات زيرت وهي غير مربوطة بدفترة: {num(d.unlinked.length)}<span className="block text-[13.5px] font-normal">لا يمكن الحكم على مبيعاتها قبل الربط</span></summary>
      <ul className="mt-2 space-y-1 text-[14px]">{d.unlinked.map(c => <li key={c.id} className="flex justify-between gap-3"><span className="min-w-0 truncate" dir="auto">{[c.name, c.city].filter(Boolean).join(" · ")}</span><span className="shrink-0 tabular-nums">الزيارات: {c.visits}</span></li>)}</ul>
      {owner && <Link href="/sales?tab=links" className="mt-1 inline-flex min-h-11 items-center text-[14px] font-semibold underline">ربط العيادات بدفترة</Link>}</details>}
    <Link href="/doctors" className={more}>عرض الأطباء كلهم ‹</Link>
  </>}</Load>;
}

/* ───────── «الالتزام بالخطة» ───────── */
const PlanLine = ({ x, href }: { x: PlanRow; href: string }) => <Link href={href} className="flex items-center gap-3 py-2.5"><span className="min-w-0 flex-1"><b className="block truncate text-[15px] font-semibold text-[var(--ink)]" dir="auto">{x.doctor}</b><span className="block truncate text-[13.5px] text-[var(--ink-soft)]">{[x.clinic, x.rep].filter(Boolean).join(" · ")}</span></span><span className="shrink-0 text-[13.5px] text-[var(--ink-soft)]">{day(x.day)}</span></Link>;
export function PlanDetails({ waiting }: { waiting: number }) {
  const [tab, setTab] = useState<"missed" | "outside">("missed");
  return <Load<PlanDetail> card="plan">{d => { const sum = (k: "missed" | "outside" | "today") => d.reps.reduce((s, r) => s + r[k], 0); return <>
    <ul className="space-y-3">{d.reps.map(r => <li key={r.id} className="rounded-[20px] bg-[var(--surface-2)] p-3.5"><Link href={`/admin/reps/${r.id}`} className="block">
      <span className="flex items-baseline justify-between gap-3"><b className="truncate text-[16px] font-semibold text-[var(--ink)]">{r.name}</b><b className="shrink-0 text-[18px] font-semibold tabular-nums text-[var(--ink)]" dir="ltr">{r.pct === null ? "—" : `${r.pct}%`}</b></span>
      {r.planned > 0 && <Bar pct={r.pct ?? 0} />}
      <span className={`mt-1.5 block ${muted}`}>{r.planned ? `نُفّذ ${r.done} من ${r.planned} · فاتت ${r.missed}` : "لا خطة لهذا الشهر حتى اليوم"} · خارج الخطة {r.outside}</span></Link></li>)}</ul>
    <p className={`mt-3 ${muted}`}>من أول الشهر حتى اليوم. تُحتسب الزيارة منفذة إذا تمت في أسبوعها.{sum("today") > 0 && ` باقٍ في خطة اليوم ${sum("today")}.`}</p>
    {waiting > 0 && <Link href="/plans" className={more}>خطط بانتظار اعتمادك: {waiting} ‹</Link>}
    <div className="mt-3"><Tabs on={tab} set={setTab} tabs={[["missed", "زيارات فاتت", sum("missed")], ["outside", "خارج الخطة", sum("outside")]]} /></div>
    {tab === "missed" ? <List key="m" rows={d.missed} empty="لا زيارات فائتة هذا الشهر" row={x => <PlanLine x={x} href={`/doctors/${x.doctor_id}`} />} /> : <List key="o" rows={d.outside} empty="كل الزيارات من الخطة" row={x => <PlanLine x={x} href={`/visits?visit=${x.id}`} />} />}
    <Link href="/visits?tab=match" className={more}>مطابقة الزيارات بالخطة ‹</Link>
  </>; }}</Load>;
}

/* ───────── «العينات» ───────── */
export function SamplesDetails() {
  return <Load<SamplesDetail> card="samples">{d => <>
    {d.custody && (d.custody.length > 0 ? <><H>عهدة كل مندوب منذ آخر تسوية</H>
      <ul className="space-y-3">{d.custody.map(r => <li key={r.id} className="rounded-[20px] bg-[var(--surface-2)] p-3.5"><b className="text-[16px] font-semibold text-[var(--ink)]">{r.name}</b>
        <ul className="mt-1 space-y-2.5">{r.products.map(p => <li key={p.name}><div className="flex items-baseline justify-between gap-3 text-[14px]"><span className="min-w-0 truncate" dir="auto">{p.name}</span><span className="shrink-0 tabular-nums text-[var(--ink-soft)]">وُزّع {num(p.used)} من {num(p.received)} · <b className={`font-semibold ${p.left < 0 ? "text-[var(--warn)]" : "text-[var(--ink)]"}`}>معه {num(p.left)}</b></span></div><Bar pct={p.received ? p.used / p.received * 100 : 0} color="var(--gold)" /></li>)}</ul></li>)}</ul>
      <Link href="/custody" className={more}>صفحة العهدة ‹</Link></> : <p className={muted}>لم تُسجّل عينات في عهدة المناديب بعد، لذلك لا يظهر المستلم والمتبقي. <Link href="/custody" className="font-semibold text-[var(--accent-text)]">تسجيل العهدة ‹</Link></p>)}
    <H>ما وُزّع خلال 90 يومًا</H>
    {!d.doctors.length ? <None>لم تُوزّع عينات في هذه المدة</None> : <>
      <p className={muted}>{d.reps.map(r => `${r.name}: ${num(r.units)}`).join(" · ")}</p>
      <List rows={d.doctors.map((x, i) => ({ ...x, id: `${i}` }))} empty="" row={x => <Link href={`/doctors/${x.doctor_id}`} className="flex items-center gap-3 py-2.5"><span className="min-w-0 flex-1"><b className="block truncate text-[15px] font-semibold text-[var(--ink)]" dir="auto">{x.doctor}</b><span className="block truncate text-[13.5px] text-[var(--ink-soft)]" dir="auto">{x.product} × {x.units} · {x.rep}</span><span className="block text-[13.5px] text-[var(--ink-soft)]">{day(x.last)}</span></span>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[13px] font-medium ${x.state === "converted" ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]" : x.state === "lost" ? "bg-[var(--gold-soft)] text-[#5c4618]" : "bg-[var(--surface-2)] text-[var(--ink-soft)]"}`}>{x.state === "unlinked" ? "غير مربوطة بدفترة" : SAMPLE_AR[x.state]}</span></Link>} />
      <p className={`mt-3 ${muted}`}>«حوّلت لطلب»: اشترت العيادة المنتج نفسه خلال 90 يومًا من أول عينة. «في المهلة»: لم تنتهِ المدة بعد.</p></>}
    <Link href="/sales?tab=doctors&view=samples" className={more}>تقرير العينات والأطباء ‹</Link>
  </>}</Load>;
}

/* ───────── «المهام» ───────── */
export function TasksDetails() {
  return <Load<TasksDetail> card="tasks">{d => <>
    <Link href="/tasks?view=full" className="es-btn-accent mb-3 w-full"><Icon name="new-visit" size={18} />مهمة جديدة</Link>
    <List rows={d.open} empty="لا مهام مفتوحة" row={t => <Link href={`/tasks?view=full&task=${t.id}`} className="block py-3"><span className="flex items-baseline justify-between gap-3"><b className="min-w-0 text-[15px] font-semibold text-[var(--ink)]" dir="auto">{t.title}</b><b className="shrink-0 text-[15px] font-semibold tabular-nums text-[var(--ink)]" dir="ltr">{t.progress}%</b></span><Bar pct={t.progress} color="var(--navy)" />
      <span className={`mt-1 block text-[13.5px] ${t.late ? "font-medium text-[var(--warn)]" : "text-[var(--ink-soft)]"}`}>{[t.reps, t.due ? `${t.late ? "متأخرة منذ" : "الموعد"} ${day(t.due)}` : "بلا موعد"].filter(Boolean).join(" · ")}</span></Link>} />
    {d.done.length > 0 && <><H>اكتملت هذا الشهر</H><List rows={d.done} empty="" row={t => <Link href={`/tasks?view=full&task=${t.id}`} className="flex items-center gap-3 py-2.5"><Icon name="check" size={18} className="shrink-0 text-[var(--accent-text)]" /><span className="min-w-0 flex-1"><b className="block truncate text-[15px] font-semibold text-[var(--ink)]" dir="auto">{t.title}</b><span className="block text-[13.5px] text-[var(--ink-soft)]">{[t.reps, day(t.day)].filter(Boolean).join(" · ")}</span></span></Link>} /></>}
    <Link href="/tasks?view=full" className={more}>صفحة المهام ‹</Link>
  </>}</Load>;
}
