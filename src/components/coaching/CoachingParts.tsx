"use client";
import { useState } from "react";
import { L } from "@/lib/fmt";
import { LEVELS, levelTone, type CompetencyTrend } from "@/lib/coaching-core";
import { Pill, TONE } from "@/components/ui";

/** Shared bits of the coaching screens: dates, the level label, the ride's state and the competency trend line. */

export const day = (d: string, o: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) =>
  new Intl.DateTimeFormat(L, { ...o, timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T12:00:00Z`));
export const shortDay = (d: string) => day(d, { day: "numeric", month: "short" });

export function LevelPill({ n }: { n: number | null | undefined }) {
  return <Pill tone={levelTone(n)}>{n ? LEVELS[n] : "لم تُلاحظ"}</Pill>;
}

/** Draft · waiting for the rep · read by the rep; `mine`: the rep reading his own report is addressed directly. */
export function RideState({ status, ack, mine = false }: { status: string; ack: string | null; mine?: boolean }) {
  if (status === "draft") return <Pill>مسودة</Pill>;
  if (mine) return ack ? <Pill tone="ok">اطّلعت عليه</Pill> : <Pill tone="warn">بانتظار اطّلاعك</Pill>;
  return ack ? <Pill tone="ok">اطّلع عليه المندوب</Pill> : <Pill tone="warn">بانتظار اطّلاع المندوب</Pill>;
}

/** An agreed action's task state. */
export function ActionState({ status }: { status: string }) {
  const [t, l] = status === "completed" ? ["ok", "مُنجز"] : status === "failed" ? ["bad", "لم يُنجز"] : status === "in_progress" ? ["warn", "قيد التنفيذ"] : ["mute", "مفتوح"];
  return <Pill tone={t as "ok" | "bad" | "warn" | "mute"}>{l}</Pill>;
}

const W = 132, H = 34, PAD = 5;
/** One competency across rides on the 4-level scale: a 2px line with 8px points; hovering or focusing a point names it. */
export function TrendLine({ t }: { t: CompetencyTrend }) {
  const [on, setOn] = useState<number | null>(null);
  const pts = t.points, step = pts.length > 1 ? (W - PAD * 2) / (pts.length - 1) : 0;
  const x = (i: number) => pts.length > 1 ? W - PAD - i * step : W / 2; // RTL: the oldest ride on the right
  const y = (s: number) => H - PAD - (s - 1) / 3 * (H - PAD * 2);
  const hit = on === null ? null : pts[on];
  return <div className="flex min-w-0 items-center gap-3">
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="shrink-0 overflow-visible" role="img" aria-label={`${t.label}: ${pts.map(p => `${shortDay(p.date)} ${LEVELS[p.score]}`).join("، ") || "لم تُقيَّم بعد"}`}>
      {[1, 2, 3, 4].map(l => <line key={l} x1={0} x2={W} y1={y(l)} y2={y(l)} stroke="var(--border)" strokeWidth={1} />)}
      {pts.length > 1 && <polyline points={pts.map((p, i) => `${x(i)},${y(p.score)}`).join(" ")} fill="none" stroke="var(--accent-strong)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
      {pts.map((p, i) => <g key={i} tabIndex={0} onMouseEnter={() => setOn(i)} onMouseLeave={() => setOn(null)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} className="cursor-default outline-none">
        <circle cx={x(i)} cy={y(p.score)} r={10} fill="transparent" />
        <circle cx={x(i)} cy={y(p.score)} r={on === i ? 5 : 4} fill={i === pts.length - 1 ? "var(--accent-strong)" : "var(--surface)"} stroke="var(--accent-strong)" strokeWidth={2} />
      </g>)}
    </svg>
    <span className="min-w-0 truncate text-[11.5px] tabular-nums text-[var(--muted)]" aria-live="polite">{hit ? `${shortDay(hit.date)} · ${LEVELS[hit.score]}` : ""}</span>
  </div>;
}

/** Up / down against the previous ride. */
export function Delta({ d }: { d: number | null }) {
  if (!d) return null;
  return <span className={`rounded-md px-1.5 text-[11px] font-semibold tabular-nums ${d > 0 ? TONE.ok : TONE.bad}`} dir="ltr">{d > 0 ? `+${d}` : `−${Math.abs(d)}`}</span>;
}
