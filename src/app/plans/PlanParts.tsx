"use client";
import type { PlanDiff as Diff, PlanItemLike } from "@/lib/plan-diff";
import { DAY_AR, PLAN_STATUS, weekday } from "@/lib/plan-week-core";

/** Small pieces shared by the rep's plan, the team board, the coverage tab and the plan history. */
const L = "ar-EG-u-nu-latn";
export const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
export const dayName = (d: string) => DAY_AR[weekday(d)];
/** "أحد", "اثنين"… for tight day chips. */
export const dayShort = (d: string) => dayName(d).replace(/^ال/, "");
export const fdate = (d: string, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" }) => new Intl.DateTimeFormat(L, { ...o, timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T12:00:00Z`));
export const weekRange = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8, 10))}–${fdate(b)}` : `${fdate(a)} – ${fdate(b)}`;
export const pct = (done: number, all: number) => all ? Math.round(done / all * 100) : null;

/** Soft tone backgrounds built from the theme tokens, so they follow every accent and dark mode. */
export const TONE = {
  ok: "bg-[var(--accent-soft)] text-[var(--accent-text)]",
  warn: "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]",
  bad: "bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] text-[var(--danger)]",
  mute: "bg-[var(--surface-2)] text-[var(--muted)]",
};
const STATUS_TONE: Record<string, string> = { approved: TONE.ok, pending: TONE.warn, needs_revision: TONE.bad, rejected: TONE.bad, draft: TONE.mute, none: TONE.mute };
export function StatusPill({ status }: { status: string }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${STATUS_TONE[status] || TONE.mute}`}>{PLAN_STATUS[status] || status}</span>;
}
/** Achievement tone: done share of planned (null = nothing planned). */
export const rateTone = (p: number | null) => p === null ? TONE.mute : p >= 80 ? TONE.ok : p >= 50 ? TONE.warn : TONE.bad;

export function Cls({ cls }: { cls: string | null }) {
  const t = cls === "A" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : cls === "B" ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--surface-3)] text-[var(--ink-soft)]";
  return <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-[9px] text-[11px] font-bold ${t}`}>{cls || "C"}</span>;
}

export function Track({ value, max }: { value: number; max: number }) {
  return <div className="es-track" role="img" aria-label={`${value} من ${max}`}><i style={{ width: `${max ? Math.min(100, value / max * 100) : 0}%` }} /></div>;
}

export const Shimmer = ({ n = 3 }: { n?: number }) => <div className="space-y-3">{Array.from({ length: n }, (_, i) => <div key={i} className="es-shimmer h-28 rounded-[24px]" />)}</div>;

/** A change request as the plan would change: added, moved, changed and removed visits. */
export function PlanDiff({ diff }: { diff: Diff<PlanItemLike> }) {
  const name = (x: PlanItemLike) => x.doctor_name || "طبيب";
  const FIELD: Record<string, string> = { product: "المنتج", priority: "الأولوية", note: "الملاحظة", date: "اليوم" };
  const day = (d: string) => `${dayName(d)} ${dm(d)}`;
  const rows = [
    ...diff.added.map((x, i) => ({ k: `a${i}`, tone: TONE.ok, mark: "+", title: name(x), sub: `إضافة يوم ${day(x.planned_date)}` })),
    ...diff.moved.map((p, i) => ({ k: `m${i}`, tone: TONE.warn, mark: "⇄", title: name(p.to), sub: `من ${day(p.from.planned_date)} إلى ${day(p.to.planned_date)}` })),
    ...diff.changed.map((p, i) => ({ k: `c${i}`, tone: TONE.mute, mark: "✎", title: name(p.to), sub: `${day(p.to.planned_date)} · ${p.fields.map(f => FIELD[f]).join("، ")}` })),
    ...diff.removed.map((x, i) => ({ k: `r${i}`, tone: TONE.bad, mark: "−", title: name(x), sub: `حذف من يوم ${day(x.planned_date)}` })),
  ];
  if (!rows.length) return <p className="py-2 text-sm text-[var(--muted)]">لا توجد تغييرات</p>;
  return <ul className="space-y-1.5">{rows.map(r => <li key={r.k} className="flex items-center gap-2.5 rounded-2xl bg-[var(--surface-2)] px-3 py-2">
    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold ${r.tone}`}>{r.mark}</span>
    <div className="min-w-0"><div className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{r.title}</div><div className="text-[11.5px] text-[var(--muted)]">{r.sub}</div></div>
  </li>)}</ul>;
}

/** The plan's checks for the reviewer (A doctors owed, empty days, repeats). */
export function Checks({ checks }: { checks: Array<{ ok: boolean; text: string }> }) {
  return <div className="flex flex-wrap gap-1.5">{checks.map(c => <span key={c.text} className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium ${c.ok ? TONE.ok : TONE.warn}`}>{c.text}</span>)}</div>;
}
