"use client";
import { L, num } from "@/lib/fmt";
import { Icon } from "@/components/Icon";
import Link from "next/link";
import type { RepWeek } from "@/lib/plan-week";
import type { RepMonthShare } from "@/lib/targets";
import { targetRow } from "@/lib/home-core";
import { PACE_COLOR, paceStatus } from "@/lib/pace-rules";

const card = "es-card-in rounded-[24px] bg-[var(--surface)]";
export type TaskRow = { id: string; title: string; due: string | null; late: boolean };
export type RecentRow = { id: string; doctor_id: string; doctor: string; clinic: string; at: string; status: string };

const TONE: Record<string, { bg: string; fg: string; bar: string }> = {
  red: { bg: "", fg: "var(--danger)", bar: "var(--danger)" },
  amber: { bg: "", fg: "var(--warn)", bar: "var(--warn)" },
  green: { bg: "", fg: "var(--accent-text)", bar: "var(--accent-strong)" },
  blue: { bg: "", fg: "var(--ink-soft)", bar: "var(--ink-soft)" },
};
const toneOf = (t: string) => TONE[/red|danger|bad/.test(t) ? "red" : /amber|warn|orange|yellow/.test(t) ? "amber" : /green|ok|good/.test(t) ? "green" : "blue"];
const dayName = (d: string) => new Intl.DateTimeFormat(L, { weekday: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const dnum = (d: string) => Number(d.slice(8, 10));

/** Entry animation for the home cards; disabled for reduced-motion. */
export function RepStyles() {
  return <style>{`
@keyframes rp-pop{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}
.rp-pop{animation:rp-pop .5s cubic-bezier(.2,.8,.2,1) both}
@media (prefers-reduced-motion:reduce){.rp-pop{animation:none}}
`}</style>;
}

export function SmartStrip({ week }: { week: RepWeek | null }) {
  const s = week?.due.filter(x => !x.planned).slice(0, 4) || [];
  if (!s.length) return null;
  return <section className={`${card} p-4 sm:p-5`} style={{ animationDelay: "40ms" }}>
    <div className="mb-4 flex items-center gap-2.5">
      <h2 className="es-card-title flex-1">أطباء مستحقون</h2>
      <Link href="/plans" className="text-[11.5px] font-semibold text-[var(--accent-text)]">الخطة ‹</Link>
    </div>
    <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1 sm:grid sm:grid-cols-2 sm:overflow-visible xl:grid-cols-4">
      {s.map((x, i) => { const t = toneOf(x.tone);
        return <Link key={x.doctor_id} href={`/visits/new?doctorId=${x.doctor_id}`} className="rp-pop relative flex min-w-[240px] snap-start flex-col gap-1 overflow-hidden rounded-2xl bg-[var(--surface-2)] p-3 pr-4 transition hover:bg-[var(--surface-3)] active:scale-[.98] sm:min-w-0" style={{ animationDelay: `${i * 70}ms` }}>
          <span className="absolute inset-y-3 right-0 w-[3px] rounded-l-full" style={{ background: t.bar }} />
          <b className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{x.name}{x.cls ? <span className="mr-1.5 rounded-md bg-[var(--surface)] px-1.5 text-[10px]">{x.cls}</span> : null}</b>
          <span className="truncate text-[11px] text-[var(--muted)]" dir="auto">{[x.clinic, x.city].filter(Boolean).join(" · ")}</span>
          <span className="line-clamp-2 min-h-[2.4em] text-[11.5px] font-medium" style={{ color: t.fg }}>{x.reason}</span>
          <span className="mt-1 flex items-center justify-between text-[11px] font-semibold text-[var(--ink)]"><span className="tabular-nums text-[var(--muted)]">{x.done}/{x.required} هذا الشهر</span><span>زيارة ‹</span></span>
        </Link>; })}
    </div>
  </section>;
}

export function WeekStrip({ week }: { week: RepWeek | null }) {
  if (!week || !week.days.length) return null;
  const k = week.kpi;
  return <section className={`${card} p-4 sm:p-5`} style={{ animationDelay: "90ms" }}>
    <div className="mb-4 flex items-center gap-2.5">
      <h2 className="es-card-title flex-1">أسبوعي</h2>
      <span className="text-[11.5px] text-[var(--muted)]">{k.done} من {k.planned} نُفّذت{k.missed ? ` · ${k.missed} فائتة` : ""}</span>
    </div>
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${week.days.filter(d => !d.closed || d.count).length}, minmax(0, 1fr))` }}>
      {week.days.filter(d => !d.closed || d.count).map(d => { const today = d.date === week.today, past = d.date < week.today, pct = d.count ? Math.round(d.done / d.count * 100) : 0;
        return <Link key={d.date} href={`/plans?start=${week.start}`} className={`flex flex-col items-center gap-1 rounded-2xl px-1 py-2.5 transition ${today ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] hover:bg-[var(--surface-3)]"} ${past && !today ? "opacity-70" : ""}`}>
          <span className={`text-[10.5px] font-medium ${today ? "opacity-80" : "text-[var(--muted)]"}`}>{dayName(d.date)}</span>
          <b className="text-[22px] font-light leading-none tabular-nums">{dnum(d.date)}</b>
          <span className={`text-[10.5px] font-medium ${today ? "" : d.count ? "text-[var(--ink)]" : "text-[var(--muted)]"}`}>{d.count ? `${d.count} زيارة` : "فارغ"}</span>
          {d.office > 0 && <span className={`inline-flex items-center gap-0.5 text-[9.5px] font-semibold ${today ? "" : "text-[var(--warn)]"}`}><Icon name="time" size={10} />{Math.round(d.office / 6) / 10}س</span>}
          <span className={`h-1 w-8 overflow-hidden rounded-full ${today ? "bg-[var(--accent-ink)]/15" : "bg-[var(--surface-3)]"}`}><span className="block h-full rounded-full transition-all duration-700" style={{ width: `${pct}%`, background: today ? "var(--accent-ink)" : "var(--accent-strong)" }} /></span>
        </Link>; })}
    </div>
  </section>;
}

export function TasksCard({ tasks, open }: { tasks: TaskRow[]; open: number }) {
  if (!tasks.length) return null;
  return <section className={`${card} p-4`} style={{ animationDelay: "200ms" }}>
    <div className="mb-4 flex items-center gap-2.5">
      <h2 className="es-card-title flex-1">مهامي</h2>
      <Link href="/work" className="text-[11.5px] font-semibold text-[var(--accent-text)]">الكل ({open}) ‹</Link>
    </div>
    <ul className="space-y-1.5">{tasks.map(t => <li key={t.id}><Link href="/work" className="flex items-center gap-2.5 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 transition hover:bg-[var(--surface-3)]">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${t.late ? "bg-[var(--danger)]" : "bg-[var(--accent)]"}`} />
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium" dir="auto">{t.title}</span>
      {t.due && <span className={`shrink-0 text-[10.5px] font-semibold ${t.late ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>{t.late ? "متأخرة" : new Intl.DateTimeFormat(L, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${t.due.slice(0, 10)}T12:00:00Z`))}</span>}
    </Link></li>)}</ul>
  </section>;
}

export function RecentVisits({ rows }: { rows: RecentRow[] }) {
  if (!rows.length) return null;
  return <section className={`${card} p-4`} style={{ animationDelay: "240ms" }}>
    <div className="mb-4 flex items-center gap-2.5">
      <h2 className="es-card-title flex-1">آخر زياراتي</h2>
      <Link href="/visits" className="text-[11.5px] font-semibold text-[var(--accent-text)]">الكل ‹</Link>
    </div>
    <ul className="space-y-1.5">{rows.map(r => <li key={r.id}><Link href={`/doctors/${r.doctor_id}`} className="flex items-center gap-2.5 rounded-xl px-2 py-2 transition hover:bg-[var(--surface-2)]">
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${r.status === "follow_up" ? "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]" : "bg-[var(--accent-soft)] text-[var(--accent-text)]"}`}><Icon name={r.status === "follow_up" ? "repeat" : "check"} size={14} /></span>
      <span className="min-w-0 flex-1"><b className="block truncate text-[13px] font-medium" dir="auto">{r.doctor}</b><span className="block truncate text-[11px] text-[var(--muted)]" dir="auto">{r.clinic}</span></span>
      <span className="shrink-0 text-[10.5px] text-[var(--muted)]">{new Intl.DateTimeFormat(L, { day: "numeric", month: "short", timeZone: "Asia/Riyadh" }).format(new Date(r.at))}</span>
    </Link></li>)}</ul>
  </section>;
}

/**
 * «هدفي هذا الشهر» on the rep's home, «الهدف هذا الشهر» on his profile (`mine` false): the month target, what Daftra shows sold,
 * % reached (the bar's tick is where he should be today) and the daily need over his remaining working days, in total and per
 * product — his own «المتابعة» on /sales (lib/targets.repMonthShare). `footer` adds a line under it.
 */
export function GoalCard({ g, mine = true, footer }: { g: RepMonthShare; mine?: boolean; footer?: React.ReactNode }) {
  const t = targetRow(g.target, g.sales, g.target_to_date), color = PACE_COLOR[paceStatus(t.pace)];
  const left = Math.max(0, t.target - t.sold);
  return <section className={`${card} p-4 sm:p-5`} aria-labelledby="goal-h">
    <div className="flex items-center justify-between gap-2"><h2 id="goal-h" className="es-card-title">{mine ? "هدفي هذا الشهر" : "الهدف هذا الشهر"}</h2><Link href="/sales" className="text-[11.5px] font-semibold text-[var(--accent-text)]">التفاصيل ‹</Link></div>
    <div className="mt-3 flex flex-wrap items-baseline gap-x-2"><span className="es-num es-num-md tabular-nums">{num(t.sold)}</span><span className="text-[13px] text-[var(--muted)]">من {num(t.target)} ر.س</span>
      <b className="mr-auto text-[20px] font-semibold tabular-nums" style={{ color }}>{t.pct === null ? "—" : `${t.pct}%`}</b></div>
    <div className="relative mt-2.5 h-2.5 overflow-hidden rounded-full bg-[var(--surface-3)]">
      <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.min(100, t.pct ?? 0)}%`, background: color }} />
      {t.due !== null && <span className="absolute inset-y-0 w-0.5 bg-[var(--ink)] opacity-40" style={{ right: `${t.due}%` }} title="المفترض حتى اليوم" />}
    </div>
    {left > 0 ? g.days_left > 0 && <div className="mt-2.5 text-[12.5px] text-[var(--ink-soft)]">المطلوب يوميًا <b className="font-semibold tabular-nums text-[var(--ink)]">{num(g.per_day.amount)} ر.س</b>{g.products.length === 1 && (g.per_day.units ?? 0) > 0 && <span className="text-[var(--muted)]"> (≈ {num(Math.ceil(g.per_day.units!))} وحدة)</span>} · {g.days_left} يوم عمل متبقٍ</div>
      : <div className="mt-2.5 text-[12.5px] font-semibold text-[var(--accent-text)]">{mine ? "بلغت هدف الشهر" : "بلغ هدف الشهر"}</div>}
    {g.products.length > 1 && <ul className="mt-3 divide-y divide-[var(--border)]">{g.products.map(p => <li key={p.id} className="py-2 text-[12.5px]">
      <div className="flex items-center gap-2"><i className="h-2 w-2 shrink-0 rounded-full" style={{ background: p.color }} /><span className="min-w-0 flex-1 truncate font-medium text-[var(--ink)]" dir="auto">{p.name}</span>
        <span dir="ltr" className="shrink-0 tabular-nums text-[var(--muted)]"><b className="font-semibold text-[var(--ink)]">{num(p.sales.amount)}</b> / {num(p.target.amount)}</span><b className="w-10 shrink-0 text-left tabular-nums text-[var(--ink)]">{p.pct === null ? "—" : `${p.pct}%`}</b></div>
      {g.days_left > 0 && (p.per_day.amount ?? 0) > 0 && <div className="mt-0.5 ps-4 text-[11.5px] text-[var(--muted)]">يوميًا <span className="tabular-nums">{num(p.per_day.amount)} ر.س</span>{(p.per_day.units ?? 0) > 0 && <span className="tabular-nums"> (≈ {num(Math.ceil(p.per_day.units!))} وحدة)</span>}</div>}
    </li>)}</ul>}
    {footer}
  </section>;
}
