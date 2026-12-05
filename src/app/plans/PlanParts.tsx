"use client";
import { L } from "@/lib/fmt";
import type { PlanDiff as Diff, PlanItemLike } from "@/lib/plan-diff";
import { DAY_AR, PLAN_STATUS, weekday } from "@/lib/plan-week-core";
import { Pill, TONE, type Tone } from "@/components/ui";

/** Small pieces shared by the rep's plan, the team board, the coverage tab and the plan history. */
export const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
export const dayName = (d: string) => DAY_AR[weekday(d)];
/** "أحد", "اثنين"… for tight day chips. */
export const dayShort = (d: string) => dayName(d).replace(/^ال/, "");
export const fdate = (d: string, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" }) => new Intl.DateTimeFormat(L, { ...o, timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T12:00:00Z`));
export const weekRange = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8, 10))}–${fdate(b)}` : `${fdate(a)} – ${fdate(b)}`;
export { pct } from "@/lib/fmt";

const STATUS_TONE: Record<string, Tone> = { approved: "ok", pending: "warn", needs_revision: "bad", rejected: "bad", draft: "mute", none: "mute" };
export function StatusPill({ status }: { status: string }) {
  return <Pill tone={STATUS_TONE[status] || "mute"}>{PLAN_STATUS[status] || status}</Pill>;
}
/** Achievement tone: done share of planned (null = nothing planned). */
export const rateTone = (p: number | null) => p === null ? TONE.mute : p >= 80 ? TONE.ok : p >= 50 ? TONE.warn : TONE.bad;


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
  return <div className="flex flex-wrap gap-1.5">{checks.map(c => <Pill key={c.text} tone={c.ok ? "ok" : "warn"} className="whitespace-normal">{c.text}</Pill>)}</div>;
}
