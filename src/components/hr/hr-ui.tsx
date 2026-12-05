"use client";
import type { HrRow } from "@/lib/hr";
import { Pill, type Tone } from "@/components/office/kit";

/** Shared bits for the employee-request screens (rep panel, admin board, home cards). */
export const KINDS = [
  { id: "leave", label: "إجازة", sub: "سنوية أو مرضية أو بدون راتب", icon: "calendar", color: "var(--accent-strong)" },
  { id: "exit_reentry", label: "خروج وعودة", sub: "تأشيرة مفردة أو متعددة", icon: "travel", color: "var(--ink-soft)" },
  { id: "advance", label: "سلفة", sub: "تُخصم من الراتب على أقساط", icon: "wallet", color: "var(--warn)" },
  { id: "salary_letter", label: "تعريف بالراتب", sub: "خطاب للبنك أو السفارة", icon: "file", color: "var(--accent-text)" },
] as const;
/** Icon tile colours for a request type (a soft tint of its colour on the card surface). */
export const kindTint = (k: { color: string }) => ({ background: `color-mix(in oklab, ${k.color} 14%, var(--surface))`, color: k.color });
export const kindOf = (k: string) => KINDS.find(x => x.id === k) || KINDS[0];
const LEAVE: Record<string, string> = { annual: "سنوية", sick: "مرضية", unpaid: "بدون راتب" };

const STATUS: Record<string, [string, Tone]> = {
  pending: ["بانتظار الموافقة", "warn"],
  reopened: ["بانتظار الموافقة", "warn"],
  in_progress: ["قيد التنفيذ", "ok"],
  deferred: ["مؤجل", "mute"],
  needs_info: ["مطلوب توضيح منك", "warn"],
  approved: ["معتمد", "ok"],
  completed: ["جاهز", "ok"],
  closed: ["مغلق", "ok"],
  rejected: ["مرفوض", "bad"],
  cancelled: ["ملغي", "mute"],
};
export function StatusPill({ s }: { s: string }) {
  const [l, t] = STATUS[s] || [s, "mute" as Tone];
  return <Pill tone={t}>{l}</Pill>;
}
import { sar } from "@/lib/fmt";
export { sar };
export const dshort = (d: string | null) => d ? new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)) : "—";
export const mlabel = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
export const daysBetween = (a: string, b: string) => Math.max(0, Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5) + 1);
export const rel = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return m < 60 ? `منذ ${Math.max(1, m)} دقيقة` : m < 1440 ? `منذ ${Math.round(m / 60)} ساعة` : `منذ ${Math.round(m / 1440)} يوم`; };

/** One-line facts under a request title (dates, destination, amount…). */
export function facts(r: HrRow): string[] {
  const d = r.hr_details || {};
  if (r.kind === "leave") return [`${LEAVE[r.hr_type || ""] || ""}`, `${dshort(r.start_date)} ← ${dshort(r.end_date)}`, `${r.days} يوم`];
  if (r.kind === "exit_reentry") return [`تأشيرة ${r.hr_type === "multiple" ? "متعددة" : "مفردة"}`, `سفر ${dshort(r.start_date)}`, r.end_date ? `عودة ${dshort(r.end_date)}` : "", d.destination ? `إلى ${d.destination}` : ""].filter(Boolean);
  if (r.kind === "advance") return [sar(r.amount), `${r.installments} ${r.installments === 1 ? "قسط" : "أقساط"} × ${sar((r.amount || 0) / (r.installments || 1))}`, r.start_date ? `من ${mlabel(r.start_date.slice(0, 7))}` : ""].filter(Boolean);
  return [String(d.addressee || ""), d.language === "en" ? "إنجليزي" : "عربي", d.include_salary === false ? "دون ذكر الراتب" : "بذكر الراتب"].filter(Boolean);
}

/** Animated balance ring (remaining of entitled). */
export function BalanceRing({ remaining, total, size = 88 }: { remaining: number; total: number; size?: number }) {
  const r = 34, L = 2 * Math.PI * r, p = total > 0 ? Math.max(0, Math.min(1, remaining / total)) : 0;
  return <svg viewBox="0 0 84 84" width={size} height={size} className="shrink-0" aria-label={`${remaining} يوم متبقي من ${total}`}>
    <circle cx="42" cy="42" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="9" />
    <circle cx="42" cy="42" r={r} fill="none" stroke={remaining <= 0 ? "var(--danger)" : p < 0.25 ? "var(--warn)" : "var(--accent-strong)"} strokeWidth="9" strokeLinecap="round" strokeDasharray={L}
      transform="rotate(-90 42 42)" className="es-hr-ring" style={{ ["--hr-len" as string]: `${L}`, strokeDashoffset: L * (1 - p) }} />
    <text x="42" y="40" textAnchor="middle" fontSize="20" fontWeight="600" fill="var(--ink)">{remaining}</text>
    <text x="42" y="56" textAnchor="middle" fontSize="9.5" fill="var(--muted)">من {total} يوم</text>
  </svg>;
}
