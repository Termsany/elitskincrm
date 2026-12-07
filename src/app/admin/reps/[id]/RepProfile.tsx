"use client";
import { useState } from "react";
import Link from "next/link";
import type { RepRow } from "@/lib/rep-board";
import type { RepWeek } from "@/lib/plan-week";
import type { Balance, PayLine } from "@/lib/hr";
import { PART_AR, PARTS, type Part, type Raw } from "@/lib/rep-score-core";
import { planPeriodLabel } from "@/lib/plan-week-core";
import { riyadhToday, sar } from "@/lib/fmt";
import { fdate, pct, rateTone, StatusPill, weekRange } from "@/app/plans/PlanParts";
import { ClassMark, TONE, Track, Stat } from "@/components/ui";
import { getVisitStatusMeta, visitStatusLabel } from "@/lib/visit-workflow";
import { DayStrip, VisitRow } from "@/app/plans/WeekBoard";
import { ScoreRing, scoreTone, StatusDot, Trend } from "../RepParts";
import RepAccount, { type Account } from "./RepAccount";
import RepCustody from "./RepCustody";
import type { CustodyView } from "@/lib/custody";
import { TABS } from "./tabs";
import RepCoaching from "@/components/coaching/RepCoaching";
import type { RepCoaching as RepCoachingData } from "@/lib/coaching";


type Visit = { id: string; day: string; time: string; status: string; done: boolean; doctor_id: string; doctor: string; clinic: string; cls: string | null; notes: string; samples: number };
type Plan = { id: string; period: string; start: string; end: string; status: string; planned: number; done: number };
type Data =
  | { tab: "overview"; week: RepWeek }
  | { tab: "visits"; page: number; pages: number; total: number; visits: Visit[] }
  | { tab: "plans"; plans: Plan[] }
  | { tab: "report"; month: string }
  | { tab: "coaching"; coaching: RepCoachingData }
  | { tab: "custody"; custody: CustodyView; products: Array<{ id: string; name: string }> }
  | { tab: "account"; account: Account; products: Array<{ id: string; name: string }>; leave: Balance | null; pay: PayLine | null; month: string };

const VISIT_TONE: Record<string, string> = { success: TONE.ok, warn: TONE.warn, danger: TONE.bad };
const visitPill = (status: string): [string, string] => [visitStatusLabel(status), VISIT_TONE[getVisitStatusMeta(status).tone] || TONE.mute];

/** What each part of the score is made of, in the rep's own numbers. */
function partLine(k: Part, r: Raw) {
  switch (k) {
    case "plan": return r.planned ? `${r.planDone} من ${r.planned} زيارة مخططة` : "لا خطة معتمدة بعد";
    case "coverage": return r.required ? `${r.covered} من ${Math.round(r.required)} زيارة مطلوبة · فئة A ${r.aCovered} من ${Math.round(r.aRequired)}` : "لا أطباء نشطون";
    case "sales": return r.expected ? `${sar(r.mtd)} من ${sar(r.expected)} المتوقع حتى اليوم` : "لا هدف لهذا الشهر";
    case "quality": return r.completed ? `${r.productive} من ${r.completed} زيارة بنتيجة` : "لا زيارات منفذة";
    case "discipline": return `${r.cancelled} ملغاة من ${r.total} · ${r.idleDays} من ${r.workDays} يوم عمل بلا زيارات`;
  }
}

export default function RepProfile({ row, owner, data }: { row: RepRow; owner: boolean; data: Data }) {
  const tabs = TABS.filter(t => owner || !("owner" in t));
  const href = (t: string) => `/admin/reps/${row.id}${t === "overview" ? "" : `?tab=${t}`}`;
  return <div className="space-y-4">
    <section className="es-card es-card-in">
      <Link href="/admin/reps" className="text-[12.5px] text-[var(--muted)] hover:text-[var(--ink)]">المناديب</Link>
      <div className="mt-2 flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <ScoreRing score={row.score} size={96} />
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold text-[var(--ink)]" dir="auto">{row.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1"><StatusDot status={row.status} />{row.product && <span className="text-[11.5px] text-[var(--muted)]">{row.product}</span>}</div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted)]"><span>تقييم الشهر</span><Trend now={row.score} prev={row.prev} />{row.prev !== null && <span className="tabular-nums">الشهر الماضي {row.prev}</span>}</div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3 sm:w-auto sm:gap-5">
          <Stat label="اليوم" value={row.today.pct ?? "—"} unit={row.today.pct === null ? undefined : "%"} sub={row.today.planned ? `${row.today.done} من ${row.today.planned}` : `${row.doneToday} زيارة`} />
          <Stat label="الأسبوع" value={row.week.pct ?? "—"} unit={row.week.pct === null ? undefined : "%"} sub={row.week.planned ? `${row.week.done} من ${row.week.planned}` : "بلا خطة"} />
          <Stat label="الهدف" value={row.salesPct ?? "—"} unit={row.salesPct === null ? undefined : "%"} sub={row.target ? sar(row.sales) : "بلا هدف"} />
        </div>
      </div>
      <nav className="es-tabs mt-4" aria-label="أقسام المندوب">{tabs.map(t => <Link key={t.key} href={href(t.key)} aria-current={data.tab === t.key} className="es-tabpill">{t.label}</Link>)}</nav>
    </section>
    {data.tab === "overview" && <Overview row={row} owner={owner} week={data.week} />}
    {data.tab === "visits" && <Visits row={row} {...data} />}
    {data.tab === "plans" && <Plans row={row} plans={data.plans} />}
    {data.tab === "report" && <Report row={row} month={data.month} />}
    {data.tab === "coaching" && <RepCoaching data={data.coaching} repId={row.id} />}
    {data.tab === "custody" && <RepCustody repId={row.id} active={row.active} data={data.custody} products={data.products} />}
    {data.tab === "account" && <RepAccount id={row.id} name={row.name} active={row.active} account={data.account} products={data.products} leave={data.leave} pay={data.pay} month={data.month} />}
  </div>;
}

function Overview({ row, owner, week }: { row: RepRow; owner: boolean; week: RepWeek }) {
  const [day, setDay] = useState(week.today >= week.start && week.today <= week.end ? week.today : week.start);
  const items = week.items.filter(i => i.date === day);
  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
    <section className="es-card es-card-in">
      <div className="flex items-baseline gap-2"><h2 className="es-card-title flex-1">هذا الأسبوع</h2><span className="text-[12px] tabular-nums text-[var(--muted)]">{weekRange(week.start, week.end)}</span></div>
      <div className="mt-3"><DayStrip days={week.days} today={week.today} day={day} onPick={setDay} /></div>
      {items.length ? <ul className="mt-3 space-y-2">{items.map(it => <VisitRow key={it.id} it={it} />)}</ul>
        : <p className="mt-4 rounded-2xl bg-[var(--surface-2)] p-4 text-center text-[13px] text-[var(--muted)]">لا زيارات مخططة في هذا اليوم</p>}
      <Link href={`/plans?repId=${row.id}`} className="mt-3 inline-block text-[12.5px] font-medium text-[var(--accent-text)] hover:underline">فتح الأسبوع في الخطط</Link>
    </section>
    <div className="space-y-4">
      <section className="es-card es-card-in" style={{ animationDelay: "60ms" }}>
        <h2 className="es-card-title">أجزاء التقييم</h2>
        {row.parts && row.raw ? <ul className="mt-3 space-y-3">{PARTS.map(k => {
          const v = row.parts![k], p = v === null ? null : Math.round(v * 100);
          return <li key={k}>
            <div className="flex items-baseline gap-2"><span className="flex-1 text-[13px] text-[var(--ink)]">{PART_AR[k]}</span>
              {row.weakest === PART_AR[k] && <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${TONE.warn}`}>الأولى بالتحسين</span>}
              <b className={`rounded-lg px-1.5 text-[12.5px] font-semibold tabular-nums ${scoreTone(p)}`}>{p ?? "—"}</b></div>
            <div className="mt-1.5"><Track value={p ?? 0} max={100} /></div>
            <div className="mt-1 text-[11.5px] tabular-nums text-[var(--muted)]">{partLine(k, row.raw!)}</div>
          </li>;
        })}</ul> : <p className="mt-3 text-[13px] text-[var(--muted)]">لا بيانات كافية لتقييم هذا الشهر</p>}
      </section>
      <section className="es-card es-card-in" style={{ animationDelay: "120ms" }}>
        <h2 className="es-card-title">الأطباء حسب الفئة هذا الشهر</h2>
        <div className="mt-3 space-y-3">{week.classes.map(c => { const p = pct(c.done, c.required); return <div key={c.cls} className="flex items-center gap-3">
          <ClassMark cls={c.cls} size="sm" fallback="C" /><div className="min-w-0 flex-1"><div className="flex items-baseline justify-between text-[12px] text-[var(--muted)]"><span>{c.doctors} طبيب</span><span className="tabular-nums">{c.done} من {c.required} زيارة</span></div>
            <div className="mt-1"><Track value={c.done} max={c.required} /></div></div>
          <b className={`w-12 shrink-0 rounded-lg py-0.5 text-center text-[12.5px] font-semibold tabular-nums ${rateTone(p)}`}>{p === null ? "—" : `${p}%`}</b></div>; })}</div>
        <div className="mt-4 grid grid-cols-3 gap-3 border-t border-[var(--border)] pt-3">
          <Stat label="زيارات الشهر" value={row.visits} />
          <Stat label="العينات" value={row.samples} unit="وحدة" />
          {owner && "expenses" in row ? <Stat label="المصروفات" value={sar(row.expenses).replace(" ر.س", "")} unit="ر.س" sub={row.returns === null ? undefined : `العائد ${row.returns} ضعف`} />
            : <Stat label="المبيعات" value={sar(row.sales).replace(" ر.س", "")} unit="ر.س" />}
        </div>
      </section>
    </div>
  </div>;
}

function Visits({ row, page, pages, total, visits }: { row: RepRow; page: number; pages: number; total: number; visits: Visit[] }) {
  const href = (p: number) => `/admin/reps/${row.id}?tab=visits${p > 1 ? `&page=${p}` : ""}`;
  return <section className="es-card es-card-in">
    <div className="flex items-baseline gap-2"><h2 className="es-card-title flex-1">الزيارات</h2><span className="text-[12px] tabular-nums text-[var(--muted)]">{total.toLocaleString("en-US")} زيارة</span></div>
    {visits.length ? <ul className="mt-3 divide-y divide-[var(--border)]">{visits.map(v => { const [l, t] = visitPill(v.status); return <li key={v.id} className="flex items-start gap-3 py-3">
      <div className="w-12 shrink-0 text-center"><b className="block text-[17px] font-light leading-none tabular-nums text-[var(--ink)]">{Number(v.day.slice(8, 10))}</b><span className="text-[10.5px] text-[var(--muted)]">{fdate(v.day, { month: "short" })}</span></div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2"><ClassMark cls={v.cls} size="sm" fallback="C" /><Link href={`/doctors/${v.doctor_id}`} className="truncate text-sm font-medium text-[var(--ink)] hover:underline" dir="auto">{v.doctor}</Link></div>
        <div className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[v.clinic, v.time, v.samples ? `${v.samples} عينة` : ""].filter(Boolean).join(" · ")}</div>
        {v.notes && <p className="mt-1 line-clamp-2 text-[12px] text-[var(--ink-soft)]" dir="auto">{v.notes}</p>}
      </div>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${t}`}>{l}</span>
    </li>; })}</ul> : <p className="mt-4 text-center text-[13px] text-[var(--muted)]">لا زيارات مسجلة بعد</p>}
    {pages > 1 && <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
      {page > 1 ? <Link href={href(page - 1)} className="es-btn-soft">الأحدث</Link> : <span />}
      <span className="text-[12px] tabular-nums text-[var(--muted)]">صفحة {page} من {pages}</span>
      {page < pages ? <Link href={href(page + 1)} className="es-btn-soft">الأقدم</Link> : <span />}
    </div>}
  </section>;
}

function Plans({ row, plans }: { row: RepRow; plans: Plan[] }) {
  return <section className="es-card es-card-in">
    <div className="flex items-center gap-2"><h2 className="es-card-title flex-1">الخطط</h2>
      <Link href={`/plans?repId=${row.id}`} className="es-btn-soft">مراجعة الأسبوع</Link></div>
    {plans.length ? <ul className="mt-3 divide-y divide-[var(--border)]">{plans.map(p => { const v = pct(p.done, p.planned); return <li key={p.id}>
      <Link href={`/plans?planId=${p.id}`} className="flex items-center gap-3 rounded-2xl px-1 py-3 hover:bg-[var(--surface-2)]">
        <div className="min-w-0 flex-1"><div className="text-sm font-medium tabular-nums text-[var(--ink)]">{weekRange(p.start, p.end)}</div>
          <div className="mt-0.5 text-[11.5px] tabular-nums text-[var(--muted)]">{planPeriodLabel(p.period)} · {p.done} من {p.planned} زيارة</div></div>
        <StatusPill status={p.status} />
        <b className={`w-12 shrink-0 rounded-lg py-0.5 text-center text-[12.5px] font-semibold tabular-nums ${rateTone(v)}`}>{v === null ? "—" : `${v}%`}</b>
      </Link></li>; })}</ul> : <p className="mt-4 text-center text-[13px] text-[var(--muted)]">لم يرسل خطة بعد</p>}
  </section>;
}

function Report({ row, month }: { row: RepRow; month: string }) {
  const now = riyadhToday().slice(0, 7);
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7));
  const src = `/reports/monthly?rep=${row.id}&month=${month}`;
  return <section className="es-card es-card-in">
    <div className="flex flex-wrap items-center gap-2"><h2 className="es-card-title flex-1">التقرير الشهري</h2>
      <a href={src} target="_blank" rel="noopener" className="es-btn-accent">فتح للطباعة</a></div>
    <div className="es-tabs mt-3">{months.map(m => <Link key={m} href={`/admin/reps/${row.id}?tab=report&month=${m}`} aria-current={m === month} className="es-tabpill">{fdate(`${m}-01`, { month: "long", year: "numeric" })}</Link>)}</div>
    <iframe src={src} title="التقرير الشهري" className="mt-4 hidden h-[1200px] w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] md:block" />
    <p className="mt-4 text-[13px] text-[var(--muted)] md:hidden">افتح التقرير لعرضه كاملًا أو حفظه PDF</p>
  </section>;
}
