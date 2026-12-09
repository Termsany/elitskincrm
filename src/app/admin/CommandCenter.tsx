"use client";
import { L } from "@/lib/fmt";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { GlyphIcon, Icon } from "@/components/Icon";
import { api } from "@/lib/api";
import type { Gap } from "@/lib/data-gaps";
import type { Morning } from "@/lib/morning-summary";
import { GapsCard } from "./HomeExtras";
import { DASH_STYLE, QuickFab, StartHere } from "./DashParts";
import { PlansToApprove, RepsToday, SalesTarget, type ProductSales, type RepToday, type TeamSales } from "./HomeTop";
import type { ActionIn } from "@/lib/dash-health";
import AdminSmartBoard from "@/components/smart/AdminSmartBoard";
import { UndoProvider } from "@/components/UndoToast";

type Box = { key: string; label: string; noun: [string, string]; count: number };
type D = {
  greeting: string; name: string; today: string; summary: string; pendingTotal: number;
  inbox: Array<Box & { items: Array<{ id: string; title: string; owner: string | null; at: string; href: string }> }>;
  gaps?: Gap[]; morning?: Morning | null;
  pulse: { today: { active: number; reps: number }; quality: { week: number; lastWeek: number }; visits: { week: number; lastWeek: number }; coverage: Array<{ cls: string; total: number; visited: number }> };
  team: RepToday[];
  insights: Array<{ tone: string; icon: string; title: string; text: string; href: string }>;
  activity: Array<{ kind: string; at: string; who: string; what: string; href: string }>;
};
const card = "rounded-[24px] bg-[var(--surface)]";
const rel = (d: string) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 1 ? "الآن" : m < 60 ? `منذ ${m} د` : m < 1440 ? `منذ ${Math.floor(m / 60)} س` : m < 2880 ? "أمس" : `منذ ${Math.floor(m / 1440)} يوم`; };
const TONE: Record<string, string> = { red: "border-r-[var(--danger)] bg-[var(--surface-2)]", amber: "border-r-[var(--warn)] bg-[var(--surface-2)]", green: "border-r-[var(--accent-strong)] bg-[var(--surface-2)]", blue: "border-r-[var(--accent)] bg-[var(--surface-2)]" };
const ACT: Record<string, string> = { visit: "🩺", plan: "🗓️", file: "📄", sign: "🖋️", signreq: "📨" };
const actIcon = (k: string) => ACT[k] ? <GlyphIcon g={ACT[k]} chip size={16} box={32} /> : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-2)] text-sm">•</span>;

/* Calm look for the dashboard: one-colour soft icons, no looping or hover motion, short transitions only. */
const CALM = `
.calm .group:hover .es-ico{animation:none!important}
.calm .dz-in,.calm .es-card-in{animation-duration:.22s!important;animation-delay:0ms!important}
.calm .dp-cta:hover{transform:none}
@media (prefers-reduced-motion:reduce){.calm *{animation:none!important;transition:none!important}}`;

export default function CommandCenter() { return <UndoProvider><Dash /></UndoProvider>; }

const SHOWN_INSIGHTS = 3;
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
    { href: "/plans?tab=coverage", label: "تغطية الأطباء", value: String(pctOf(covV, covT) ?? "—"), unit: "%", sub: covA ? `فئة A: ${covA.visited}/${covA.total}` : "هذا الشهر" },
  ];
  return <section id="dash-pulse" className={`${card} dz-in scroll-mt-24 p-5 sm:p-6`} aria-labelledby="pulse-h">
    <div className="flex items-center justify-between gap-2"><h2 id="pulse-h" className="es-card-title">نبض الأسبوع</h2><Link href="/admin/reports" className="text-xs font-semibold text-[var(--accent-text)]">التقارير ‹</Link></div>
    <div className="mt-3 grid grid-cols-3 divide-x divide-x-reverse divide-[var(--border)]">{cells.map(c => <Link key={c.href} href={c.href} className="min-w-0 px-2 py-1 text-center first:pr-0 last:pl-0 hover:opacity-80">
      <div className="truncate text-[11.5px] text-[var(--muted)]">{c.label}</div>
      <div className="mt-1 flex items-baseline justify-center" dir="ltr"><span className="text-[24px] font-light tabular-nums text-[var(--ink)]">{c.value}</span><span className="es-unit">{c.unit}</span></div>
      <div className="mt-0.5 truncate text-[11px] text-[var(--muted)]">{c.sub}</div>
    </Link>)}</div>
  </section>;
}

/**
 * The admin home. The owner's morning first: sales against target (the /sales views), the reps today, plans waiting for
 * approval; then how many other decisions wait (the queue itself is /work), one strip of the week's visit numbers,
 * the suggested actions and insights, and the activity folded away. The sales manager gets the same page: every block
 * reads data his scope allows (lib/manager-scope), and the owner-only decision groups are filtered server-side.
 */
function Dash() {
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(false); const [allInsights, setAllInsights] = useState(false);
  const [team, setTeam] = useState<TeamSales | null>(null); const [prods, setProds] = useState<ProductSales | null>(null);
  const load = async () => { try { const r = await fetch("/api/admin/dashboard", { cache: "no-store" }); if (!r.ok) throw 0; const j = await r.json(); setD(j); setErr(false); } catch { setErr(true); } };
  const month = d?.today.slice(0, 7) || "";
  const loadSales = async (m: string) => {
    const [t, p] = await Promise.all([api<TeamSales>(`/api/sales?view=team&month=${m}`), api<ProductSales>(`/api/sales?view=products&month=${m}`)]);
    if (t.ok) setTeam(t.data); if (p.ok) setProds(p.data);
  };
  const mgr = !!(d as { manager?: boolean } | null)?.manager, known = !!d;
  const monthRef = useRef(""); useEffect(() => { monthRef.current = month; }, [month]);
  useEffect(() => { if (month) void loadSales(month); }, [month]);
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") { void load(); if (monthRef.current) void loadSales(monthRef.current); } }, 120000); return () => clearInterval(t); }, []);
  const [nx, setNx] = useState<number | null>(null);
  useEffect(() => { if (known) fetch("/api/smart", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => setNx(typeof j?.nextWeek?.withPlan === "number" ? j.nextWeek.withPlan : null)).catch(() => {}); }, [known]);
  const openPalette = () => window.dispatchEvent(new Event("open-command-palette"));
  if (err && !d) return <div className={`${card} mt-4 p-8 text-center`}><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]"><Icon name="warn" size={28} /></div><div className="mt-2 font-semibold">تعذر تحميل لوحة القيادة</div><button onClick={() => void load()} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)]">إعادة المحاولة</button></div>;
  if (!d) return <div className="mt-4 space-y-4"><div className="h-28 animate-pulse rounded-[28px] bg-[var(--surface)]" /><div className="h-64 animate-pulse rounded-[28px] bg-[var(--surface)]" /><div className="h-72 animate-pulse rounded-[28px] bg-[var(--surface)]" /></div>;

  // plans have their own block; the rest are counted here and decided on /work
  const box = d.inbox.filter(x => x.key !== "plans");
  const plans = d.inbox.find(x => x.key === "plans")?.items || [];
  const boxTotal = box.reduce((s, x) => s + x.count, 0);
  const dateLabel = new Date(`${d.today}T12:00:00`).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "long" });
  const hasSales = !!team && ((team.total.target.amount ?? 0) > 0 || (team.total.sales.amount ?? 0) > 0);
  const sec = [...(hasSales ? [["#dash-sales", "المبيعات"]] : []), ["#dash-team", "المناديب"], ...(plans.length ? [["#dash-plans", "الخطط"]] : []), ...(boxTotal ? [["#dash-decisions", "القرارات"]] : []), ["#dash-pulse", "الزيارات"]] as Array<[string, string]>;

  const header = <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
    <div className="min-w-0"><div className="text-[13px] text-[var(--muted)]">{dateLabel}</div><h1 className="mt-1 text-[26px] font-semibold leading-tight tracking-tight text-[var(--ink)] sm:text-[30px]">{d.greeting}، {d.name}</h1><p className="mt-1.5 text-sm text-[var(--muted)]">{d.summary}</p></div>
    <div className="flex min-w-0 items-center gap-2">
      <nav aria-label="أقسام الصفحة" className="es-tabs min-w-0 flex-1 lg:flex-none">{sec.map(([href, l], i) => <a key={href} href={href} aria-current={i === 0 ? "true" : undefined} className="es-tabpill">{l}</a>)}</nav>
      <button type="button" onClick={openPalette} aria-label="بحث سريع" className="es-iconbtn h-[38px] w-[38px] rounded-[12px] lg:hidden"><Icon name="search" size={18} /></button>
    </div>
  </section>;

  const aIn: ActionIn = { manager: mgr, reps: d.pulse.today.reps, withPlan: nx, pendingTotal: d.pendingTotal, insights: d.insights, morning: d.morning || null };

  /* ───────── the other decisions: counts only; the queue is /work ───────── */
  const decisions = boxTotal > 0 && <Link id="dash-decisions" href="/work#decisions" className={`${card} dz-in scroll-mt-24 flex items-center gap-3 p-5 transition hover:bg-[var(--surface-2)] sm:px-6`}>
    <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><h2 className="es-card-title">بانتظار قرارك</h2><span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-ink)]">{boxTotal}</span></div>
      <p className="mt-1 text-[13px] leading-6 text-[var(--ink-soft)]">{box.map(x => `${x.count} ${x.count === 1 ? x.noun[0] : x.noun[1]}`).join(" · ")}</p></div>
    <span className="es-iconbtn es-iconbtn-sm shrink-0" aria-hidden><Icon name="chevron-left" size={16} /></span>
  </Link>;

  // the first red insight is already a «ابدأ من هنا» action
  const firstRed = d.insights.find(x => x.tone === "red");
  const rest = d.insights.filter(x => x !== firstRed);
  const shownInsights = allInsights ? rest : rest.slice(0, SHOWN_INSIGHTS);
  const insights = rest.length > 0 && <section className={`${card} dz-in p-5`}>
    <h2 className="es-card-title mb-3">يستحق انتباهك</h2>
    <div className="space-y-2">{shownInsights.map((x, k) => <Link key={k} href={x.href} className={`block rounded-2xl border-r-[3px] p-3 transition hover:translate-x-[-2px] ${TONE[x.tone]}`}><div className="flex items-center gap-3"><GlyphIcon g={x.icon} chip size={18} box={34} /><div><div className="text-sm font-semibold text-[var(--ink)]">{x.title}</div><div className="mt-0.5 text-[11px] leading-5 text-[var(--muted)]">{x.text}</div></div></div></Link>)}</div>
    {rest.length > SHOWN_INSIGHTS && <button type="button" onClick={() => setAllInsights(!allInsights)} className="mt-2 w-full py-1.5 text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]">{allInsights ? "أقل" : `عرض الكل (${rest.length})`}</button>}
  </section>;

  /* ───────── the activity, folded: the visits themselves live on /visits ───────── */
  const activity = d.activity.length > 0 && <details className={`${card} group p-5`}>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><h2 className="es-card-title">آخر النشاط</h2>
      <span className="flex items-center gap-1 text-xs font-semibold text-[var(--muted)]"><span className="group-open:hidden">عرض</span><span className="hidden group-open:inline">إخفاء</span><Icon name="chevron-left" size={14} className="-rotate-90 transition group-open:rotate-90" /></span></summary>
    <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-2">{d.activity.map((a, k) => <Link key={k} href={a.href} className="flex min-w-0 items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-[var(--surface-2)]">{actIcon(a.kind)}<div className="min-w-0 flex-1 truncate text-sm"><span className="font-medium">{a.who}</span> <span className="text-[var(--muted)]" dir="auto">{a.what}</span></div><span className="shrink-0 text-[10px] text-[var(--muted)]">{rel(a.at)}</span></Link>)}</div>
  </details>;

  const gapsCard = d.gaps && d.gaps.length > 0 ? <GapsCard gaps={d.gaps} onDone={() => void load()} /> : null;
  const plansBlock = <PlansToApprove items={plans} onDone={() => void load()} />;

  return <div className="calm flex flex-col gap-4 pb-24 lg:gap-5 lg:pb-6">
    <style>{CALM}{DASH_STYLE}</style>
    {header}
    {/* phone: one column in reading order; desktop: two independent stacks, so a short card never leaves a hole beside a tall one */}
    <div className="flex flex-col gap-4 lg:gap-5 xl:grid xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:items-start">
      <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-5">
        {team && hasSales && <div className="order-1 min-w-0 empty:hidden"><SalesTarget month={month} team={team} products={prods} owner={!mgr} /></div>}
        <div className="order-6 min-w-0 empty:hidden"><StartHere input={aIn} today={d.today} onDone={() => void load()} /></div>
        <div className="order-7 min-w-0 empty:hidden"><AdminSmartBoard /></div>
        {activity && <div className="order-10 min-w-0 empty:hidden">{activity}</div>}
      </div>
      <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-5">
        <div className="order-2 min-w-0 empty:hidden"><RepsToday team={d.team} /></div>
        <div className="order-3 min-w-0 empty:hidden">{plansBlock}</div>
        {decisions && <div className="order-4 min-w-0 empty:hidden">{decisions}</div>}
        <div className="order-5 min-w-0 empty:hidden"><Pulse p={d.pulse} /></div>
        {gapsCard && <div className="order-8 min-w-0 empty:hidden">{gapsCard}</div>}
        {insights && <div className="order-9 min-w-0 empty:hidden">{insights}</div>}
      </div>
    </div>
    <QuickFab mgr={mgr} />
  </div>;
}
