"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { GlyphIcon, Icon } from "@/components/Icon";
import AdminSmartBoard from "@/components/smart/AdminSmartBoard";
import { useToast } from "@/components/Toast";
import { api } from "@/lib/api";
import { L } from "@/lib/fmt";
import { remindPlans } from "../DashParts";
import { GapsCard } from "../HomeExtras";
import { CALM, type D } from "../dash-data";

const card = "rounded-[24px] bg-[var(--surface)]";
const rel = (d: string) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 1 ? "الآن" : m < 60 ? `منذ ${m} د` : m < 1440 ? `منذ ${Math.floor(m / 60)} س` : m < 2880 ? "أمس" : `منذ ${Math.floor(m / 1440)} يوم`; };
const TONE: Record<string, string> = { red: "border-r-[var(--danger)] bg-[var(--surface-2)]", amber: "border-r-[var(--warn)] bg-[var(--surface-2)]", green: "border-r-[var(--accent-strong)] bg-[var(--surface-2)]", blue: "border-r-[var(--accent)] bg-[var(--surface-2)]" };
const ACT: Record<string, string> = { visit: "🩺", plan: "🗓️", file: "📄", sign: "🖋️", signreq: "📨" };
const actIcon = (k: string) => ACT[k] ? <GlyphIcon g={ACT[k]} chip size={16} box={32} /> : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-2)] text-sm">•</span>;

const pctOf = (a: number, b: number) => b ? Math.round(a / b * 100) : null;
const signed = (n: number, suf = "") => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}${suf}`;

/** «نبض الأسبوع»: three numbers the top of the page does not show, each opening its detail page. */
function Pulse({ p }: { p: D["pulse"] }) {
  const covT = p.coverage.reduce((s, c) => s + c.total, 0), covV = p.coverage.reduce((s, c) => s + c.visited, 0), covA = p.coverage.find(c => c.cls === "A");
  const vDelta = p.visits.lastWeek ? Math.round((p.visits.week - p.visits.lastWeek) / p.visits.lastWeek * 100) : null;
  const qDelta = p.quality.lastWeek && p.visits.week ? p.quality.week - p.quality.lastWeek : null;
  const tone = (n: number | null) => n === null || n === 0 ? "flat" : n > 0 ? "up" : "down";
  const cells: Array<{ href: string; label: string; value: string; unit: string; sub: React.ReactNode }> = [
    { href: "/visits?tab=visits", label: "زيارات آخر 7 أيام", value: String(p.visits.week), unit: "زيارة", sub: vDelta === null ? "لا مقارنة" : <span className="es-delta" data-tone={tone(vDelta)}><b dir="ltr">{signed(vDelta, "%")}</b></span> },
    { href: "/visits?tab=insights", label: "جودة الزيارات", value: p.visits.week ? String(p.quality.week) : "—", unit: "/100", sub: qDelta === null ? "آخر 7 أيام" : <span className="es-delta" data-tone={tone(qDelta)}><b dir="ltr">{signed(qDelta)}</b></span> },
    { href: "/plans?tab=coverage", label: "تغطية الأطباء", value: String(pctOf(covV, covT) ?? "—"), unit: "%", sub: covA ? `فئة A\u200F: ${covA.visited} من ${covA.total} طبيب` : "هذا الشهر" },
  ];
  return <section id="dash-pulse" className={`${card} dz-in scroll-mt-24 p-5 sm:p-6`} aria-labelledby="pulse-h">
    <div className="flex items-center justify-between gap-2"><h2 id="pulse-h" className="es-card-title">نبض الأسبوع</h2><Link href="/admin/reports" className="text-xs font-semibold text-[var(--accent-text)]">التقارير ‹</Link></div>
    <div className="mt-3 grid grid-cols-3">{cells.map(c => <Link key={c.href} href={c.href} className="min-w-0 px-2 py-1 text-center first:pr-0 last:pl-0 hover:opacity-80">
      <div className="truncate text-[13px] text-[var(--muted)]">{c.label}</div>
      <div className="mt-1 flex items-baseline justify-center" dir="ltr"><span className="text-[24px] font-light tabular-nums text-[var(--ink)]">{c.value}</span><span className="es-unit">{c.unit}</span></div>
      <div className="mt-0.5 truncate text-[13px] text-[var(--muted)]">{c.sub}</div>
    </Link>)}</div>
  </section>;
}

/** What comes next: next week's plans with a reminder for who has not sent his, and the month's preparation in its season. */
function Ahead({ reps }: { reps: number }) {
  const toast = useToast();
  const [sent, setSent] = useState<number | null>(null); const [failed, setFailed] = useState(false); const [busy, setBusy] = useState(false);
  const [prep, setPrep] = useState<{ month: string; season: boolean; reps: number; ready: number } | null>(null);
  const load = useCallback(async () => {
    const [s, m] = await Promise.all([api<{ nextWeek?: { withPlan?: number } }>("/api/smart"), api<{ month: string; season: boolean; reps: number; ready: number }>("/api/plans/month?brief=1")]);
    const n = s.ok ? s.data.nextWeek?.withPlan : undefined; setSent(typeof n === "number" ? Math.min(n, reps) : null); setFailed(typeof n !== "number");
    setPrep(m.ok && m.data.season && m.data.reps > 0 ? m.data : null);
  }, [reps]);
  useEffect(() => { void load(); }, [load]);
  return <>
    <section className={`${card} flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6`} aria-labelledby="next-h">
      <div className="min-w-0"><h2 id="next-h" className="es-card-title">خطط الأسبوع القادم</h2><p className="mt-0.5 text-[14px] text-[var(--ink-soft)]">{failed ? "تعذر تحميل حالة الخطط" : sent === null ? "جارٍ التحميل…" : !reps ? "لا مناديب نشطين" : sent >= reps ? "أرسل جميع المناديب خططهم" : `أُرسلت ${sent} من ${reps} خطط للأسبوع القادم`}</p></div>
      {sent !== null && sent < reps && <button type="button" disabled={busy} onClick={() => { setBusy(true); void remindPlans(toast).then(() => { setBusy(false); void load(); }); }} className="es-btn-soft disabled:opacity-60">{busy ? "جارٍ الإرسال…" : "ذكّر من لم يرسل"}</button>}
    </section>
    {prep && <Link href="/plans?tab=month" className={`${card} flex items-center justify-between gap-3 p-5 transition hover:bg-[var(--surface-2)] sm:p-6`}>
      <span className="min-w-0"><b className="es-card-title block">تجهيز {new Date(`${prep.month}-15T12:00:00`).toLocaleDateString(L, { month: "long" })}</b><span className="mt-0.5 block text-[14px] text-[var(--ink-soft)]">{prep.ready} من {prep.reps} جاهزون بالتوقع وخطة الأسبوع الأول</span></span><Icon name="chevron-left" size={18} className="shrink-0 text-[var(--muted)]" />
    </Link>}
  </>;
}

/**
 * «المتابعة»: what the home used to carry below the day's decisions — what comes next, the week's pulse, sales intelligence, missing data,
 * the alerts and the latest activity. The sales manager's answer is already filtered by the same API (lib/admin-dashboard).
 */
export default function FollowUp() {
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(false);
  const load = () => fetch("/api/admin/dashboard", { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject()).then(j => { setD(j); setErr(false); }).catch(() => setErr(true));
  useEffect(() => { void load(); }, []);
  if (!d) return err ? <div className={`${card} p-8 text-center`}><Icon name="warn" size={28} className="mx-auto text-[var(--warn)]" /><div className="mt-2 font-semibold">تعذر تحميل المتابعة</div><button type="button" onClick={() => void load()} className="es-btn-accent mt-3">إعادة المحاولة</button></div>
    : <div className="space-y-4"><div className="h-36 animate-pulse rounded-[24px] bg-[var(--surface)]" /><div className="h-64 animate-pulse rounded-[24px] bg-[var(--surface)]" /></div>;
  const activity = d.activity.length > 0 && <details className={`${card} group p-5`}>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><h2 className="es-card-title">آخر النشاط</h2>
      <span className="flex items-center gap-1 text-xs font-semibold text-[var(--muted)]"><span className="group-open:hidden">عرض</span><span className="hidden group-open:inline">إخفاء</span><Icon name="chevron-left" size={14} className="-rotate-90 transition group-open:rotate-90" /></span></summary>
    <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-2">{d.activity.map((a, k) => <Link key={k} href={a.href} className="flex min-w-0 items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-[var(--surface-2)]">{actIcon(a.kind)}<div className="min-w-0 flex-1 truncate text-sm"><span className="font-medium">{a.who}</span> <span className="text-[var(--muted)]" dir="auto">{a.what}</span></div><span className="shrink-0 text-[13px] text-[var(--muted)]">{rel(a.at)}</span></Link>)}</div>
  </details>;

  return <div className="calm flex flex-col gap-4 xl:grid xl:grid-cols-2 xl:items-start xl:gap-5"><style>{CALM}</style>
    <div className="flex min-w-0 flex-col gap-4 xl:gap-5">
      <Ahead reps={d.pulse.today.reps} />
      <Pulse p={d.pulse} />
      <section className={`${card} p-5 sm:p-6`} aria-labelledby="alerts-h"><h2 id="alerts-h" className="es-card-title mb-3">التنبيهات</h2>
        {!d.insights.length ? <p className="text-[14px] text-[var(--ink-soft)]">لا تنبيهات الآن</p> :
    <div className="space-y-2">{d.insights.map((x, k) => <Link key={k} href={x.href} className={`block rounded-2xl border-r-[3px] p-3 transition hover:translate-x-[-2px] ${TONE[x.tone]}`}><div className="flex items-center gap-3"><GlyphIcon g={x.icon} chip size={18} box={34} /><div><div className="text-sm font-semibold text-[var(--ink)]">{x.title}</div><div className="mt-0.5 text-[13px] leading-5 text-[var(--muted)]">{x.text}</div></div></div></Link>)}</div>}
      </section>
      {!!d.gaps?.length && <GapsCard gaps={d.gaps} onDone={() => void load()} />}
    </div>
    <div className="flex min-w-0 flex-col gap-4 xl:gap-5"><AdminSmartBoard />{activity}</div>
  </div>;
}
