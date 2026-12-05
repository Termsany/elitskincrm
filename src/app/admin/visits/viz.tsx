"use client";
/* Small shared visual pieces for the visits hub. */
import { L } from "@/lib/fmt";
import { TONE, type Tone } from "@/components/ui";
export { L };
export const BAND: Record<string, { label: string; ring: string; chip: string; bar: string; text: string }> = {
  excellent: { label: "ممتازة", ring: "var(--accent-strong)", chip: TONE.ok, bar: "bg-[var(--accent-strong)]", text: "text-[var(--accent-text)]" },
  good: { label: "جيدة", ring: "var(--color-amber-500)", chip: TONE.warn, bar: "bg-amber-500", text: "text-[var(--warn)]" },
  weak: { label: "ضعيفة", ring: "var(--danger)", chip: TONE.bad, bar: "bg-[var(--danger)]", text: "text-[var(--danger)]" },
};
export const REACT: Record<string, { label: string; tone: Tone }> = {
  interested: { label: "مهتم", tone: "ok" },
  neutral: { label: "محايد", tone: "mute" },
  not_interested: { label: "غير مهتم", tone: "bad" },
};
export const fd = (d: string, o: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(L, o);
export const ago = (min: number | null) => min === null ? "—" : min < 1 ? "الآن" : min < 60 ? `منذ ${min} د` : min < 1440 ? `منذ ${Math.floor(min / 60)} س${min % 60 ? ` و${min % 60} د` : ""}` : `منذ ${Math.floor(min / 1440)} يوم`;
export const secs = (s: number) => s < 60 ? `${s} ث` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} د`;

export function Ring({ value, size = 44, stroke = 5, band, label }: { value: number | null; size?: number; stroke?: number; band?: string | null; label?: string }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, v = value ?? 0;
  const color = band ? BAND[band]?.ring : value === null ? "var(--surface-3)" : v >= 75 ? BAND.excellent.ring : v >= 50 ? BAND.good.ring : BAND.weak.ring;
  return <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
    <svg width={size} height={size} className="-rotate-90"><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, v) / 100)} style={{ transition: "stroke-dashoffset .8s cubic-bezier(.2,.8,.2,1)" }} /></svg>
    <span className="absolute text-center leading-none"><b className="block font-medium tabular-nums text-[var(--ink)]" style={{ fontSize: size * 0.3 }}>{value ?? "—"}</b>{label && <span className="block text-[9px] text-[var(--muted)]">{label}</span>}</span>
  </div>;
}

/** Day strip 07:00 → 24:00 with a dot per visit. */
export function DayStrip({ items, onPick }: { items: Array<{ id: string; hm: string; doctor: string; band: string | null; red: boolean; planned: boolean }>; onPick?: (id: string) => void }) {
  const pos = (hm: string) => { const [h, m] = hm.split(":").map(Number); const t = (h < 5 ? h + 24 : h) + m / 60; return Math.min(100, Math.max(0, (t - 7) / 18 * 100)); };
  return <div className="relative h-9">
    <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[var(--surface-3)]" />
    {[9, 12, 15, 18, 21, 24].map(h => <span key={h} className="absolute top-full translate-x-1/2 text-[9px] text-[var(--muted)]" style={{ right: `${(h - 7) / 18 * 100}%` }}>{h === 24 ? "12ص" : h > 12 ? `${h - 12}م` : `${h}${h === 12 ? "ظ" : "ص"}`}</span>)}
    {items.map(i => <button key={i.id} type="button" title={`${i.hm} · ${i.doctor}`} onClick={() => onPick?.(i.id)}
      className={`absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 translate-x-1/2 rounded-full border-2 border-[var(--surface)] transition hover:scale-150 ${i.red ? "bg-[var(--danger)]" : i.band ? BAND[i.band].bar : "bg-[var(--surface-3)]"}`} style={{ right: `${pos(i.hm)}%` }} />)}
  </div>;
}

export function Bars({ data, max }: { data: Array<{ key: string; label: string; value: number; sub?: string; tone?: string }>; max?: number }) {
  const m = max ?? Math.max(1, ...data.map(d => d.value));
  return <div className="space-y-2">{data.map(d => <div key={d.key} className="flex items-center gap-3 text-sm">
    <span className="w-28 shrink-0 truncate font-medium text-[var(--ink)]" title={d.label}>{d.label}</span>
    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-3)]"><div className={`h-full rounded-full ${d.tone || "bg-[var(--accent)]"}`} style={{ width: `${d.value / m * 100}%`, transition: "width .7s cubic-bezier(.2,.8,.2,1)" }} /></div>
    <span className="w-14 shrink-0 text-left text-xs font-medium tabular-nums text-[var(--ink)]">{d.value}{d.sub ? <span className="font-normal text-[var(--muted)]"> {d.sub}</span> : null}</span>
  </div>)}</div>;
}
