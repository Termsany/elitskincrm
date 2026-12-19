"use client";
import { num } from "@/lib/fmt";
import { Icon } from "@/components/Icon";
import Link from "next/link";
import type { RepMonthShare } from "@/lib/targets";
import { targetRow } from "@/lib/home-core";
import { PACE_COLOR, paceStatus } from "@/lib/pace-rules";
import { rowState, type Need } from "@/lib/rep-home";
import { hm } from "./CheckinCard";

export const card = "es-card es-card-in";
export type PlanItem = { id: string; doctor_id: string; doctor_name: string; clinic_name: string | null; city: string | null; classification: string | null; note: string | null; visit_id: string | null; done_at: string | null; done: boolean };

/** «خطة اليوم»: «3 من 8» with a slim bar, then each doctor except the one in the card above (`skip`): ✓ done (opens the visit) · checked in (opens the visit form) · not yet (checks in). */
export function PlanList({ plan, waiting, skip, busy, onCheckIn, present }: { plan: PlanItem[]; waiting: Map<string, string>; skip: string | null; busy: string; onCheckIn: (p: PlanItem) => void; present?: (doctorId: string) => string }) {
  const ids = new Set(waiting.keys()), done = plan.filter(p => p.done).length, pct = Math.round(done / plan.length * 100);
  return <section className={card} aria-labelledby="plan-h" style={{ animationDelay: "60ms" }}>
    <div className="flex items-baseline justify-between gap-2"><h2 id="plan-h" className="es-card-title">خطة اليوم</h2><span className="text-[13px] tabular-nums text-[var(--muted)]">{done} من {plan.length}</span></div>
    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={plan.length} aria-label="المنجز من خطة اليوم">
      <div className="h-full rounded-full bg-[var(--accent-strong)] transition-[width] duration-700" style={{ width: `${pct}%` }} /></div>
    <ul className="-mx-2 mt-3 empty:hidden">{plan.map((p, i) => {
      if (p.doctor_id === skip) return null;
      const st = rowState(p, ids), at = waiting.get(p.doctor_id);
      const body = <>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold tabular-nums ${st === "done" ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : st === "waiting" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--muted)]"}`}>
          {st === "done" ? <Icon name="check" size={16} /> : st === "waiting" ? <Icon name="map" size={15} /> : i + 1}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5"><b className={`truncate text-[14.5px] font-medium ${st === "done" ? "text-[var(--muted)]" : "text-[var(--ink)]"}`} dir="auto">{p.doctor_name}</b>
            {p.classification && <span className="shrink-0 text-[11px] font-semibold text-[var(--muted)]">{p.classification}</span>}</span>
          <span className="block truncate text-[12px] text-[var(--muted)]" dir="auto">{st === "done" ? `أُنجزت ${p.done_at}` : st === "waiting" ? `حضور ${hm(at!)}` : [p.clinic_name, p.city].filter(Boolean).join(" · ")}</span>
        </span>
        {st === "waiting" ? <span className="shrink-0 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-[13px] font-semibold text-[var(--accent-ink)]">أكمل</span>
          : st === "todo" ? <span className={`shrink-0 text-[12.5px] font-medium ${busy === p.doctor_id ? "text-[var(--accent-text)]" : "text-[var(--muted)]"}`}>{busy === p.doctor_id ? "جارٍ التسجيل…" : "حضور"}</span>
          : <Icon name="chevron-left" size={16} className="shrink-0 text-[var(--muted)]" />}
      </>;
      const cls = `flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-right transition hover:bg-[var(--surface-2)]`;
      return <li key={p.id} className="flex items-center gap-1.5">{st === "todo"
        ? <button type="button" disabled={!!busy} onClick={() => onCheckIn(p)} aria-label={`تسجيل حضور عند ${p.doctor_name}`} className={`${cls} min-w-0 flex-1 disabled:opacity-70`}>{body}</button>
        : <Link href={st === "done" ? `/visits?visit=${p.visit_id}` : `/visits/new?doctorId=${p.doctor_id}`} className={`${cls} min-w-0 flex-1`}>{body}</Link>}
        {present && st !== "done" && <Link href={present(p.doctor_id)} aria-label={`اعرض المنتجات على ${p.doctor_name}`} title="اعرض المنتجات"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--navy)] transition hover:bg-[var(--surface-3)]"><Icon name="products" size={18} /></Link>}</li>;
    })}</ul>
  </section>;
}

/**
 * «هدفي» on the rep's home, «الهدف هذا الشهر» on his profile (`mine` false): % of the month target in a ring (coloured by pace,
 * as on /sales), sold / target, the daily need; the products, each with its daily need, open on a tap.
 * The numbers are the rep's own «المتابعة» (lib/targets.repMonthShare).
 */
export function GoalCard({ g, mine = true }: { g: RepMonthShare; mine?: boolean }) {
  const t = targetRow(g.target, g.sales, g.target_to_date), color = PACE_COLOR[paceStatus(t.pace)];
  const left = Math.max(0, t.target - t.sold), pct = t.pct ?? 0, R = 42, C = 2 * Math.PI * R;
  return <section className={`${card} flex flex-col`} aria-labelledby="goal-h" style={{ animationDelay: "120ms" }}>
    <div className="flex items-baseline justify-between gap-2"><h2 id="goal-h" className="es-card-title">{mine ? "هدفي" : "الهدف هذا الشهر"}</h2>
      <Link href="/sales" className="flex min-h-11 items-center text-[12.5px] font-medium text-[var(--accent-text)]">التفاصيل</Link></div>
    <div className="mt-1 flex flex-1 items-center gap-5">
      <div className="relative h-[104px] w-[104px] shrink-0" role="img" aria-label={`${mine ? "بلغت" : "بلغ"} ${pct}% من هدف الشهر`}>
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
          <circle cx="50" cy="50" r={R} fill="none" stroke="var(--surface-3)" strokeWidth="9" />
          <circle cx="50" cy="50" r={R} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(100, pct) / 100)} className="transition-[stroke-dashoffset] duration-700" />
        </svg>
        <b className="absolute inset-0 flex items-center justify-center text-[24px] font-semibold tabular-nums text-[var(--ink)]" dir="ltr">{pct}%</b>
      </div>
      <div className="min-w-0 flex-1 space-y-2.5">
        <div><div className="text-[12px] text-[var(--muted)]">المبيعات</div>
          <div className="tabular-nums text-[var(--ink)]"><b className="text-[18px] font-semibold">{num(t.sold)}</b> <span className="text-[12.5px] text-[var(--muted)]">من {num(t.target)} ر.س</span></div></div>
        {left > 0 ? g.days_left > 0 && <div><div className="text-[12px] text-[var(--muted)]">المطلوب يوميًا</div>
          <div className="tabular-nums text-[var(--ink)]"><b className="text-[16px] font-semibold">{num(g.per_day.amount)}</b> <span className="text-[12.5px] text-[var(--muted)]">ر.س · {g.days_left} يوم عمل</span></div></div>
          : <div className="text-[13px] font-semibold text-[var(--accent-text)]">{mine ? "بلغت هدف الشهر" : "بلغ هدف الشهر"}</div>}
      </div>
    </div>
    {g.products.length > 1 && <details className="group mt-3 border-t border-[var(--border)]">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-[13px] font-medium text-[var(--ink-soft)] [&::-webkit-details-marker]:hidden">حسب المنتج<Icon name="chevron" size={16} className="transition group-open:rotate-180" /></summary>
      <ul className="pb-1">{g.products.map(p => <li key={p.id} className="py-2 text-[13px]">
        <div className="flex items-center gap-2"><i className="h-2 w-2 shrink-0 rounded-full" style={{ background: p.color }} /><span className="min-w-0 flex-1 truncate text-[var(--ink)]" dir="auto">{p.name}</span>
          <span dir="ltr" className="shrink-0 tabular-nums text-[var(--muted)]">{num(p.sales.amount)} / {num(p.target.amount)}</span><b className="w-11 shrink-0 text-left font-semibold tabular-nums text-[var(--ink)]">{p.pct === null ? "—" : `${p.pct}%`}</b></div>
        {g.days_left > 0 && (p.per_day.amount ?? 0) > 0 && <div className="mt-0.5 ps-4 text-[12px] text-[var(--muted)]">يوميًا <span className="tabular-nums">{num(p.per_day.amount)} ر.س</span>{(p.per_day.units ?? 0) > 0 && <span className="tabular-nums"> (≈ {num(Math.ceil(p.per_day.units!))} وحدة)</span>}</div>}
      </li>)}</ul>
    </details>}
  </section>;
}

const DOT: Record<Need["tone"], string> = { bad: "bg-[var(--danger)]", warn: "bg-[var(--warn)]", mute: "bg-[var(--muted)]" };
type Action = NonNullable<Need["action"]>;
const BUSY: Record<Action, string> = { "draft-week": "جارٍ التجهيز…", device: "جارٍ التفعيل…" };
/** «مطلوب منك»: one compact list of what needs his action; hidden when nothing does. `busy` is the action under way. */
export function NeedsCard({ items, busy, onAction }: { items: Need[]; busy: Action | null; onAction: (a: Action) => void }) {
  if (!items.length) return null;
  const row = "flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 text-right transition hover:bg-[var(--surface-2)]";
  return <section className={card} aria-labelledby="needs-h" style={{ animationDelay: "180ms" }}>
    <h2 id="needs-h" className="es-card-title mb-1.5">مطلوب منك</h2>
    <ul className="-mx-2">{items.map(x => { const body = <>
      <i className={`h-2 w-2 shrink-0 rounded-full ${DOT[x.tone]}`} /><span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--ink)]" dir="auto">{x.label}</span>
      {x.action ? <span className="shrink-0 text-[12.5px] font-semibold text-[var(--accent-text)]">{busy === x.action ? BUSY[x.action] : x.cta}</span> : <Icon name="chevron-left" size={16} className="shrink-0 text-[var(--muted)]" />}</>;
      return <li key={x.key}>{x.action
        ? <button type="button" disabled={!!busy} onClick={() => onAction(x.action!)} className={`${row} disabled:opacity-70`}>{body}</button>
        : <Link href={x.href!} className={row}>{body}</Link>}</li>; })}</ul>
  </section>;
}

/** Three big shortcuts under the top card: present a product, log a visit, a doctor outside today's plan. */
export function QuickTiles({ onOther, className = "" }: { onOther: () => void; className?: string }) {
  const tile = "es-card es-card-in flex min-h-[64px] flex-col items-center justify-center gap-1.5 !p-3 text-center text-[13.5px] font-semibold text-[var(--ink)] transition hover:bg-[var(--surface-2)] sm:flex-row sm:justify-start sm:gap-3 sm:text-right sm:text-[14.5px]";
  const ic = "grid h-10 w-10 shrink-0 place-items-center rounded-2xl sm:h-11 sm:w-11";
  return <nav aria-label="اختصارات" className={`grid grid-cols-3 gap-2.5 ${className}`}>
    <Link href="/products" className={tile}><span className={`${ic} bg-[var(--gold-soft)] text-[var(--gold)]`}><Icon name="products" size={20} /></span><span className="min-w-0 leading-tight">عرض منتج</span></Link>
    <Link href="/visits/new" className={tile}><span className={`${ic} bg-[var(--accent-soft)] text-[var(--accent-text)]`}><Icon name="new-visit" size={20} /></span><span className="min-w-0 leading-tight">تسجيل زيارة</span></Link>
    <button type="button" onClick={onOther} className={tile}><span className={`${ic} bg-[var(--surface-2)] text-[var(--ink-soft)]`}><Icon name="doctors" size={20} /></span><span className="min-w-0 leading-tight">طبيب خارج الخطة</span></button>
  </nav>;
}

/** «آخر ما عرضته»: the products he presented this week, one tap to present again. */
export function RecentShown({ items }: { items: { id: string; name: string; seconds: number }[] }) {
  return <section className={card} aria-labelledby="shown-h">
    <h2 id="shown-h" className="es-card-title">آخر ما عرضته</h2>
    <ul className="-mx-2 mt-2">{items.map(x => <li key={x.id}>
      <Link href={`/products?present=${x.id}`} className="flex min-h-12 items-center gap-3 rounded-2xl px-2 text-[14px] transition hover:bg-[var(--surface-2)]">
        <span className="min-w-0 flex-1 truncate text-[var(--ink)]"><bdi>{x.name}</bdi><span className="text-[var(--muted)]"> · {Math.max(1, Math.round(x.seconds / 60))} دقيقة</span></span>
        <span className="shrink-0 text-[13px] font-semibold text-[var(--accent-text)]">اعرض</span></Link></li>)}</ul>
  </section>;
}
