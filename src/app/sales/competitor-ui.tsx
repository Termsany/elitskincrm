import { L, sar } from "@/lib/fmt";
import type { CompetitorLive } from "@/lib/competitors";
import { INK } from "@/components/ui";

/** Shared pieces of «المنافسون» (السوق and الملفات). */
export const day = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString(L, { day: "numeric", month: "short", timeZone: "UTC" });
export const PERIODS = [30, 90, 180, 365] as const;
export const PERIOD_AR: Record<number, string> = { 30: "30 يومًا", 90: "90 يومًا", 180: "6 أشهر", 365: "12 شهرًا" };

export function Trend({ t }: { t: number | null }) {
  if (t === null) return <span className={`text-[11px] ${INK.mute}`}>جديد</span>;
  return <span className={`text-[11px] font-semibold tabular-nums ${t > 0 ? INK.bad : t < 0 ? INK.ok : INK.mute}`} dir="ltr">{t > 0 ? `+${t}%` : t < 0 ? `−${Math.abs(t)}%` : "0%"}</span>;
}

export function Fig({ label, v, sub, tone }: { label: string; v: string; sub?: React.ReactNode; tone?: string }) {
  return <div className="min-w-0"><div className="truncate text-[12px] text-[var(--muted)]">{label}</div><div className={`truncate text-[22px] font-light tabular-nums ${tone || "text-[var(--ink)]"}`}>{v}</div>{sub && <div className="text-[11px] tabular-nums text-[var(--muted)]">{sub}</div>}</div>;
}

/** The prices reported in the field (latest, lowest, median) against the Daftra list price of each of our products it competes with. */
export function PricesVsOurs({ prices: pr, threatens }: Pick<CompetitorLive, "prices" | "threatens">) {
  return <>
    <div className="mb-1.5 text-[12px] font-medium text-[var(--muted)]">الأسعار المبلّغ عنها مقابل سعرنا (دون الضريبة)</div>
    <div className="grid grid-cols-3 gap-2 text-center">{([["الأحدث", pr.latest], ["الأدنى", pr.min], ["الوسيط", pr.median]] as const).map(([l, v]) =>
      <div key={l} className="rounded-xl bg-[var(--surface)] p-2"><div className="text-[10.5px] text-[var(--muted)]">{l}</div><div className="text-[13px] font-medium tabular-nums text-[var(--ink)]">{v !== null ? sar(v) : "—"}</div></div>)}</div>
    <div className="mt-1 text-[10.5px] text-[var(--muted)]">{pr.n ? `${pr.n} سعر في الفترة` : "لا أسعار في الفترة"}</div>
    {threatens.length > 0 ? <ul className="mt-2 space-y-1">{threatens.map(t => <li key={t.id} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface)] px-3 py-1.5 text-[12.5px]">
      <span dir="auto">{t.name}</span><span className="tabular-nums">{t.price !== null ? sar(t.price) : <span className={INK.mute}>بلا سعر في دفترة</span>}
        {t.price !== null && pr.median !== null && <span className={`ms-2 text-[11px] font-semibold ${pr.median < t.price ? INK.bad : INK.ok}`} dir="ltr">{(d => d > 0 ? `+${d}%` : `${d}%`)(Math.round((pr.median - t.price) / t.price * 100))}</span>}</span>
    </li>)}</ul> : <p className="mt-2 text-[11.5px] text-[var(--muted)]">لم يُحدَّد المنتج الذي ينافسه في الكتالوج</p>}
  </>;
}
