"use client";
import { num, sar } from "@/lib/fmt";
import { PACE_COLOR, paceStatus } from "@/lib/pace-rules";
import { INK } from "@/components/ui";

/** Shared bits of the sales page: money/units, months, the period switch and the progress colours. */
export type Both = { amount: number | null; units: number | null; by?: Array<{ name: string; units: number }> };
export type Period = { kind: "month"; month: string } | { kind: "year"; year: number };

export const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
export const mName = (m: string, withYear = true) => `${MONTHS[Number(m.slice(5, 7)) - 1] || m}${withYear ? ` ${m.slice(0, 4)}` : ""}`;
export const addMonth = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
export const periodQuery = (p: Period) => p.kind === "month" ? `month=${p.month}` : `year=${p.year}`;
export const periodLabel = (p: Period) => p.kind === "month" ? mName(p.month) : `سنة ${p.year}`;

export const units = (n: number | null | undefined) => n === null || n === undefined ? "—" : `${num(Math.round(n))} وحدة`;
/** Units of a figure: per product when it covers more than one (a box and a kit are never added up). */
export const unitsOf = (v: Both) => !v.by ? units(v.units) : v.by.length ? v.by.map(x => `${x.name} ${num(Math.round(x.units))}`).join(" · ") : "—";
export const money = (n: number | null | undefined) => n === null || n === undefined ? "—" : sar(n);
export const NO_PRICE = "بلا سعر في دفترة";

/** pct → tone (the one pace scale, lib/pace-rules) */
export const toneOf = (pct: number | null): keyof typeof INK => { const s = paceStatus(pct); return s === "good" ? "ok" : s === "warn" ? "warn" : s === "bad" ? "bad" : "mute"; };
export const colorOf = (pct: number | null) => PACE_COLOR[paceStatus(pct)];

/** Month ⇄ year switch with arrows. */
export function PeriodSwitch({ p, set, today }: { p: Period; set: (p: Period) => void; today: string }) {
  const step = (n: number) => set(p.kind === "month" ? { kind: "month", month: addMonth(p.month, n) } : { kind: "year", year: p.year + n });
  return <div className="flex items-center gap-1.5">
    <div className="flex h-9 rounded-xl bg-[var(--surface-2)] p-0.5 text-[12.5px] font-medium">
      <button type="button" aria-pressed={p.kind === "month"} onClick={() => set({ kind: "month", month: p.kind === "month" ? p.month : today.slice(0, 7) })} className="rounded-[10px] px-3 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]">شهر</button>
      <button type="button" aria-pressed={p.kind === "year"} onClick={() => set({ kind: "year", year: p.kind === "year" ? p.year : Number(p.month.slice(0, 4)) })} className="rounded-[10px] px-3 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]">سنة</button>
    </div>
    <button type="button" aria-label="السابق" onClick={() => step(-1)} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--ink)]">›</button>
    <span className="min-w-[6.5rem] text-center text-[13px] font-semibold text-[var(--ink)]">{periodLabel(p)}</span>
    <button type="button" aria-label="التالي" onClick={() => step(1)} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--ink)]">‹</button>
  </div>;
}

/** A thin progress bar coloured by pace. */
export function Bar({ pct }: { pct: number | null }) {
  return <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]"><div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%`, background: colorOf(pct) }} /></div>;
}

/** Money on top, units under it. */
export function Pair({ v, strong = false, tone, bare = false }: { v: Both; strong?: boolean; /** amount only: the units are listed elsewhere */ bare?: boolean; tone?: keyof typeof INK }) {
  return <span className="inline-flex flex-col items-end leading-tight">
    <span className={`tabular-nums ${strong ? "font-semibold" : "font-medium"} ${tone ? INK[tone] : "text-[var(--ink)]"}`}>{money(v.amount)}</span>
    {!bare && <span className="text-[11px] tabular-nums text-[var(--muted)]" dir="auto">{unitsOf(v)}</span>}
  </span>;
}

/** A 6-month sparkline. */
export function Spark({ data, color = "var(--accent-strong)" }: { data: number[]; color?: string }) {
  const max = Math.max(1, ...data), w = 72, h = 22, step = data.length > 1 ? w / (data.length - 1) : w;
  const pts = data.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(" ");
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0" aria-hidden style={{ transform: "scaleX(-1)" }}>
    <polyline points={pts} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
  </svg>;
}
