"use client";
import { TONE } from "@/app/plans/PlanParts";

/** Pieces shared by the reps list, the rep profile and the account forms. */
export const FIELD = "h-11 w-full min-w-0 rounded-2xl bg-[var(--field)] px-3.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)]";

/** Today's state of a rep (rep-board): a done visit today, idle on a work day, off (leave, office or weekend), or a stopped account. */
const STATUS: Record<string, [string, string]> = {
  active: ["في الميدان", "bg-[var(--accent-strong)]"],
  idle: ["بلا زيارات اليوم", "bg-[var(--danger)]"],
  off: ["إجازة أو مكتب", "bg-[var(--surface-3)]"],
  stopped: ["موقوف", "bg-[var(--surface-3)]"],
};
export function StatusDot({ status }: { status: string }) {
  const [label, dot] = STATUS[status] || STATUS.off;
  return <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]"><span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />{label}</span>;
}

/** Score tone: 80+ good, 60+ watch, lower needs follow-up. */
export const scoreTone = (s: number | null) => s === null ? TONE.mute : s >= 80 ? TONE.ok : s >= 60 ? TONE.warn : TONE.bad;

/** The month score as a ring (0–100). */
export function ScoreRing({ score, size = 112 }: { score: number | null; size?: number }) {
  const r = 44, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, score ?? 0));
  const stroke = score === null ? "var(--surface-3)" : score >= 80 ? "var(--accent-strong)" : score >= 60 ? "var(--warn)" : "var(--danger)";
  return <div className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
    <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden="true">
      <circle cx="50" cy="50" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="8" />
      <circle cx="50" cy="50" r={r} fill="none" stroke={stroke} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${c * v / 100} ${c}`} className="es-hr-ring" />
    </svg>
    <div className="text-center"><b className="block text-[28px] font-light leading-none tabular-nums text-[var(--ink)]">{score ?? "—"}</b><span className="text-[11px] text-[var(--muted)]">من 100</span></div>
  </div>;
}

/** Change against last month, in points. */
export function Trend({ now, prev }: { now: number | null; prev: number | null }) {
  if (now === null || prev === null) return null;
  const d = now - prev;
  return <span className="es-delta" data-tone={d > 0 ? "up" : d < 0 ? "down" : "flat"}><b>{d > 0 ? `+${d}` : d}</b></span>;
}

/** A labelled number with its unit and a line under it. */
export function Stat({ label, value, unit, sub }: { label: string; value: React.ReactNode; unit?: string; sub?: React.ReactNode }) {
  return <div className="min-w-0"><div className="text-[12px] text-[var(--muted)]">{label}</div>
    <div className="flex items-baseline"><span className="es-num es-num-md">{value}</span>{unit && <span className="es-unit">{unit}</span>}</div>
    {sub && <div className="truncate text-[11.5px] tabular-nums text-[var(--muted)]">{sub}</div>}</div>;
}
