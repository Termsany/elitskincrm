"use client";
import { useState } from "react";
import Link from "next/link";
import type { RepRow } from "@/lib/rep-board";
import type { RepWeek } from "@/lib/plan-week";
import type { Balance, PayLine } from "@/lib/hr";
import type { RepOverview, RepVisit } from "@/lib/rep-profile";
import type { RepState } from "@/lib/home-core";
import { SAMPLE_DAYS } from "@/lib/rep-profile-core";
import { days } from "@/lib/owner-alerts-core";
import { PART_AR, PARTS, type Part, type Raw } from "@/lib/rep-score-core";
import { planPeriodLabel } from "@/lib/plan-week-core";
import { riyadhToday, sar } from "@/lib/fmt";
import { fdate, pct, rateTone, StatusPill, weekRange } from "@/app/plans/PlanParts";
import { ClassMark, TONE, Track, Stat } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { getVisitStatusMeta, visitStatusLabel } from "@/lib/visit-workflow";
import { DayStrip, VisitRow } from "@/app/plans/WeekBoard";
import { GoalCard } from "@/app/RepParts";
import { DeviceTag, ScoreRing, scoreTone, Trend } from "../RepParts";
import type { SetupStatus } from "@/lib/device-status";
import RepAccount, { type Account } from "./RepAccount";
import RepCustody from "./RepCustody";
import type { CustodyView } from "@/lib/custody";
import { TABS } from "./tabs";
import RepCoaching from "@/components/coaching/RepCoaching";
import { LevelPill, RideState } from "@/components/coaching/CoachingParts";
import type { RepCoaching as RepCoachingData } from "@/lib/coaching";

type Plan = { id: string; period: string; start: string; end: string; status: string; planned: number; done: number };
type Data =
  | { tab: "overview"; view: RepOverview }
  | { tab: "visits"; page: number; pages: number; total: number; visits: RepVisit[] }
  | { tab: "plans"; week: RepWeek; plans: Plan[] }
  | { tab: "report"; month: string }
  | { tab: "coaching"; coaching: RepCoachingData }
  | { tab: "custody"; custody: CustodyView; products: Array<{ id: string; name: string }> }
  | { tab: "account"; account: Account; products: Array<{ id: string; name: string }>; leave: Balance | null; pay: PayLine | null; month: string };

const VISIT_TONE: Record<string, string> = { success: TONE.ok, warn: TONE.warn, danger: TONE.bad };
const visitPill = (status: string): [string, string] => [visitStatusLabel(status), VISIT_TONE[getVisitStatusMeta(status).tone] || TONE.mute];
const LINK = "shrink-0 text-[11.5px] font-semibold text-[var(--accent-text)] hover:underline";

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

/** Today's state, as on the home's «المناديب اليوم» (lib/home-core repDay). */
const STATE: Record<RepState, [string, string]> = {
  active: ["في الميدان", "bg-[var(--accent-strong)]"], paused: ["متوقف", "bg-[var(--warn)]"], done: ["أنهى خطة اليوم", "bg-[var(--accent)]"],
  idle: ["لم يبدأ بعد", "bg-[var(--danger)]"], off: ["إجازة أو عمل مكتبي", "bg-[var(--surface-3)]"],
};
const hours = (min: number) => min < 60 ? `${min} د` : `${Math.floor(min / 60)} س`;

export default function RepProfile({ row, owner, data, device }: { row: RepRow; owner: boolean; data: Data; device: SetupStatus | undefined }) {
  const main = TABS.filter(t => !("owner" in t)), manage = owner ? TABS.filter(t => "owner" in t) : [];
  const href = (t: string) => `/admin/reps/${row.id}${t === "overview" ? "" : `?tab=${t}`}`;
  const tab = (t: { key: string; label: string }) => <Link key={t.key} href={href(t.key)} aria-current={data.tab === t.key} className="es-tabpill">{t.label}</Link>;
  const view = data.tab === "overview" ? data.view : null;
  return <div className="space-y-4">
    <section className="es-card es-card-in">
      <Link href="/admin/reps" className="text-[12.5px] text-[var(--muted)] hover:text-[var(--ink)]">المناديب</Link>
      <div className="mt-2 flex items-center gap-4">
        <ScoreRing score={row.score} size={76} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold text-[var(--ink)]" dir="auto">{row.name}</h1>
          {(row.product || view?.cities.length) && <div className="mt-0.5 truncate text-[12px] text-[var(--muted)]" dir="auto">{[row.product, view?.cities.join(" · ")].filter(Boolean).join(" — ")}</div>}
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted)]"><span>تقييم الشهر</span><Trend now={row.score} prev={row.prev} />{row.prev !== null && <span className="tabular-nums">الشهر الماضي {row.prev}</span>}</div>
          {row.active && <div className="mt-1.5"><DeviceTag s={device} detail /></div>}
        </div>
      </div>
      {view && <Today row={row} day={view.day} />}
      <nav className="es-tabs mt-4 items-center" aria-label="أقسام المندوب">{main.map(tab)}
        {manage.length > 0 && <><span className="mx-1 h-5 w-px shrink-0 bg-[var(--border)]" aria-hidden /><span className="shrink-0 px-1 text-[11.5px] font-semibold text-[var(--muted)]">إدارة</span>{manage.map(tab)}</>}</nav>
    </section>
    {view && <Overview row={row} owner={owner} view={view} />}
    {data.tab === "visits" && <Visits row={row} {...data} />}
    {data.tab === "plans" && <Plans row={row} week={data.week} plans={data.plans} />}
    {data.tab === "report" && <Report row={row} month={data.month} />}
    {data.tab === "coaching" && <RepCoaching data={data.coaching} repId={row.id} />}
    {data.tab === "custody" && <RepCustody repId={row.id} active={row.active} data={data.custody} products={data.products} />}
    {data.tab === "account" && <RepAccount id={row.id} name={row.name} active={row.active} moved={row.moved} account={data.account} products={data.products} leave={data.leave} pay={data.pay} month={data.month} />}
  </div>;
}

/** His day so far: the state, when he started, his last activity and today's plan. */
function Today({ row, day }: { row: RepRow; day: RepOverview["day"] }) {
  if (!row.active) return <div className="mt-3 flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-[12.5px] text-[var(--muted)]"><span className="h-2.5 w-2.5 rounded-full bg-[var(--surface-3)]" />الحساب موقوف</div>;
  if (!day) return null;
  const [label, dot] = STATE[day.state];
  const bits = [day.startedAt && `بدأ ${day.startedAt}`, day.lastAt && day.lastAt !== day.startedAt && `آخر نشاط ${day.lastAt}`,
    day.planned ? `الخطة ${day.done} من ${day.planned}` : day.visits ? `${day.visits} زيارة` : ""].filter(Boolean);
  return <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-[12.5px]">
    <span className="flex items-center gap-2 font-semibold text-[var(--ink)]"><span className={`h-2.5 w-2.5 rounded-full ${dot}`} aria-hidden />{label}{day.state === "paused" && day.sinceMin !== null && <span className="font-normal text-[var(--muted)]">منذ {hours(day.sinceMin)}</span>}</span>
    {bits.length > 0 && <span className="tabular-nums text-[var(--muted)]" dir="auto">{bits.join(" · ")}</span>}
    {day.openCheckins > 0 && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE.warn}`}>{day.openCheckins} حضور بلا زيارة</span>}
  </div>;
}

/** «الملف»: target, compliance and quality, then the doctors to visit, the rides and the last visits; empty sections are left out. */
function Overview({ row, owner, view }: { row: RepRow; owner: boolean; view: RepOverview }) {
  const q = view.quality, s = view.samples, monthPlan = pct(row.raw?.planDone || 0, row.raw?.planned || 0);
  return <div className="grid items-start gap-4 lg:grid-cols-2">
    <div className="space-y-4">
      {view.goal && <GoalCard g={view.goal} mine={false} />}
      <section className="es-card es-card-in" style={{ animationDelay: "60ms" }}>
        <h2 className="es-card-title">الالتزام والجودة</h2>
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
          {row.week.planned > 0 && <Stat label="خطة الأسبوع" value={row.week.pct ?? "—"} unit="%" sub={`${row.week.done} من ${row.week.planned} زيارة`} />}
          {(row.raw?.planned || 0) > 0 && <Stat label="خطة الشهر" value={monthPlan ?? "—"} unit="%" sub={`${row.raw!.planDone} من ${row.raw!.planned} حتى أمس`} />}
          <Stat label="زيارات الشهر" value={q.visits} unit="زيارة" />
          {q.avgQuality !== null && <Stat label="جودة الزيارة" value={q.avgQuality} unit="من 100" tone={q.avgQuality >= 75 ? "ok" : q.avgQuality >= 50 ? undefined : "bad"} />}
          {s.rate !== null && <Stat label="تحويل العينات" value={s.rate} unit="%" sub={`${s.converted} من ${s.decided} · ${SAMPLE_DAYS} يومًا`} />}
          {owner && (row.expenses ?? 0) > 0 && <Stat label="مصروفات الشهر" value={sar(row.expenses!).replace(" ر.س", "")} unit="ر.س" sub={row.returns == null ? undefined : `العائد ${row.returns} ضعف`} />}
        </div>
        {q.flagged > 0 && <Link href={`/visits?tab=visits&repId=${row.id}&flag=any&period=month`} className={`mt-4 flex items-center gap-2 rounded-2xl px-3 py-2.5 text-[12.5px] font-medium ${TONE.bad}`}>
          <Icon name="flag" size={14} /><span className="flex-1">{q.flagged} زيارة هذا الشهر عليها تنبيه موقع أو تسجيل جماعي</span><Icon name="chevron-left" size={14} /></Link>}
        {row.parts && row.raw && <details className="group mt-4 border-t border-[var(--border)] pt-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-medium text-[var(--ink)]"><span className="flex-1">أجزاء تقييم الشهر</span>
            {row.weakest && <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${TONE.warn}`}>الأولى بالتحسين: {row.weakest}</span>}
            <Icon name="chevron" size={14} className="text-[var(--muted)] transition group-open:rotate-180" /></summary>
          <ul className="mt-3 space-y-3">{PARTS.map(k => {
            const v = row.parts![k], p = v === null ? null : Math.round(v * 100);
            return <li key={k}>
              <div className="flex items-baseline gap-2"><span className="flex-1 text-[13px] text-[var(--ink)]">{PART_AR[k]}</span><b className={`rounded-lg px-1.5 text-[12.5px] font-semibold tabular-nums ${scoreTone(p)}`}>{p ?? "—"}</b></div>
              <div className="mt-1.5"><Track value={p ?? 0} max={100} /></div>
              <div className="mt-1 text-[11.5px] tabular-nums text-[var(--muted)]">{partLine(k, row.raw!)}</div>
            </li>;
          })}</ul>
        </details>}
      </section>
    </div>
    <div className="space-y-4">
      {view.needs.total > 0 && <section className="es-card es-card-in" style={{ animationDelay: "90ms" }}>
        <div className="flex items-baseline gap-2"><h2 className="es-card-title flex-1">أطباء يحتاجون زيارة</h2>
          <Link href={`/doctors?repId=${row.id}&tag=late`} className={LINK}>عرض الكل {view.needs.total > view.needs.rows.length ? `(${view.needs.total})` : ""} ‹</Link></div>
        <ul className="mt-2 divide-y divide-[var(--border)]">{view.needs.rows.map(d => <li key={d.id}><Link href={`/doctors/${d.id}`} className="flex items-center gap-3 rounded-xl px-1 py-2.5 transition hover:bg-[var(--surface-2)]">
          <ClassMark cls={d.classification || null} size="sm" fallback="C" />
          <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-medium text-[var(--ink)]" dir="auto">{d.name}</div>
            {(d.clinic_name || d.city) && <div className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[d.clinic_name, d.city].filter(Boolean).join(" · ")}</div>}</div>
          <span className={`shrink-0 text-[12px] font-semibold tabular-nums ${d.a ? "text-[var(--danger)]" : "text-[var(--warn)]"}`}>{days(d.days_since)}</span>
        </Link></li>)}</ul>
      </section>}
      {view.rides.length > 0 && <section className="es-card es-card-in" style={{ animationDelay: "120ms" }}>
        <div className="flex items-baseline gap-2"><h2 className="es-card-title flex-1">المرافقات</h2><Link href={`/admin/reps/${row.id}?tab=coaching`} className={LINK}>الكل ‹</Link></div>
        <ul className="mt-2 divide-y divide-[var(--border)]">{view.rides.map(r => <li key={r.id}><Link href={`/coaching/${r.id}`} className="flex items-center gap-3 rounded-xl px-1 py-2.5 transition hover:bg-[var(--surface-2)]">
          <span className="w-12 shrink-0 text-[11.5px] tabular-nums text-[var(--muted)]">{fdate(r.date, { day: "numeric", month: "short" })}</span>
          <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-medium text-[var(--ink)]" dir="auto">{r.coach}</div>
            {r.avg !== null && <div className="text-[11.5px] tabular-nums text-[var(--muted)]">الكفاءات {r.avg} من 4</div>}</div>
          {r.status === "draft" ? <RideState status={r.status} ack={r.ack} /> : <LevelPill n={r.overall} />}
        </Link></li>)}</ul>
      </section>}
      {view.recent.length > 0 && <section className="es-card es-card-in" style={{ animationDelay: "150ms" }}>
        <div className="flex items-baseline gap-2"><h2 className="es-card-title flex-1">آخر النشاط</h2><Link href={`/admin/reps/${row.id}?tab=visits`} className={LINK}>كل الزيارات ‹</Link></div>
        <ul className="mt-2 divide-y divide-[var(--border)]">{view.recent.map(v => { const [l, t] = visitPill(v.status); return <li key={v.id}><Link href={`/visits?visit=${v.id}`} className="flex items-start gap-3 rounded-xl px-1 py-2.5 transition hover:bg-[var(--surface-2)]">
          <span className="w-12 shrink-0 text-[11.5px] leading-5 tabular-nums text-[var(--muted)]">{v.day === riyadhToday() ? v.time : fdate(v.day, { day: "numeric", month: "short" })}</span>
          <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="truncate text-[13px] font-medium text-[var(--ink)]" dir="auto">{v.doctor}</span>{!v.done && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${t}`}>{l}</span>}</div>
            {v.notes.trim() && <p className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]" dir="auto">{v.notes.trim()}</p>}</div>
        </Link></li>; })}</ul>
      </section>}
    </div>
  </div>;
}

function Visits({ row, page, pages, total, visits }: { row: RepRow; page: number; pages: number; total: number; visits: RepVisit[] }) {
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

/** «الخطط»: this week day by day and each class's month coverage, then his plans. */
function Plans({ row, week, plans }: { row: RepRow; week: RepWeek; plans: Plan[] }) {
  const [day, setDay] = useState(week.today >= week.start && week.today <= week.end ? week.today : week.start);
  const items = week.items.filter(i => i.date === day);
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
    <section className="es-card es-card-in">
      <div className="flex items-baseline gap-2"><h2 className="es-card-title flex-1">هذا الأسبوع</h2><span className="text-[12px] tabular-nums text-[var(--muted)]">{weekRange(week.start, week.end)}</span></div>
      <div className="mt-3"><DayStrip days={week.days} today={week.today} day={day} onPick={setDay} /></div>
      {items.length ? <ul className="mt-3 space-y-2">{items.map(it => <VisitRow key={it.id} it={it} />)}</ul>
        : <p className="mt-4 rounded-2xl bg-[var(--surface-2)] p-4 text-center text-[13px] text-[var(--muted)]">لا زيارات مخططة في هذا اليوم</p>}
      <div className="mt-4 space-y-3 border-t border-[var(--border)] pt-3">{week.classes.map(c => { const p = pct(c.done, c.required); return <div key={c.cls} className="flex items-center gap-3">
        <ClassMark cls={c.cls} size="sm" fallback="C" /><div className="min-w-0 flex-1"><div className="flex items-baseline justify-between text-[12px] text-[var(--muted)]"><span>{c.doctors} طبيب</span><span className="tabular-nums">{c.done} من {c.required} زيارة هذا الشهر</span></div>
          <div className="mt-1"><Track value={c.done} max={c.required} /></div></div>
        <b className={`w-12 shrink-0 rounded-lg py-0.5 text-center text-[12.5px] font-semibold tabular-nums ${rateTone(p)}`}>{p === null ? "—" : `${p}%`}</b></div>; })}</div>
    </section>
    <section className="es-card es-card-in" style={{ animationDelay: "60ms" }}>
      <div className="flex items-center gap-2"><h2 className="es-card-title flex-1">الخطط</h2>
        <Link href={`/plans?repId=${row.id}`} className="es-btn-soft">مراجعة الأسبوع</Link></div>
      {plans.length ? <ul className="mt-3 divide-y divide-[var(--border)]">{plans.map(p => { const v = pct(p.done, p.planned); return <li key={p.id}>
        <Link href={`/plans?planId=${p.id}`} className="flex items-center gap-3 rounded-2xl px-1 py-3 hover:bg-[var(--surface-2)]">
          <div className="min-w-0 flex-1"><div className="text-sm font-medium tabular-nums text-[var(--ink)]">{weekRange(p.start, p.end)}</div>
            <div className="mt-0.5 text-[11.5px] tabular-nums text-[var(--muted)]">{planPeriodLabel(p.period)} · {p.done} من {p.planned} زيارة</div></div>
          <StatusPill status={p.status} />
          <b className={`w-12 shrink-0 rounded-lg py-0.5 text-center text-[12.5px] font-semibold tabular-nums ${rateTone(v)}`}>{v === null ? "—" : `${v}%`}</b>
        </Link></li>; })}</ul> : <p className="mt-4 text-center text-[13px] text-[var(--muted)]">لم يرسل خطة بعد</p>}
    </section>
  </div>;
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
