"use client";
import { L } from "@/lib/fmt";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { GlyphIcon, Icon } from "@/components/Icon";
import { api } from "@/lib/api";
import type { Gap } from "@/lib/data-gaps";
import type { Morning } from "@/lib/morning-summary";
import { GapsCard, InboxList } from "./HomeExtras";
import { Delta, HealthHero, KpiTile, QuickFab, StartHere } from "./DashParts";
import { PlansToApprove, RepsToday, SalesTarget, type ProductSales, type RepToday, type TeamSales } from "./HomeTop";
import type { ActionIn, HealthIn } from "@/lib/dash-health";
import AdminSmartBoard from "@/components/smart/AdminSmartBoard";
import { UndoProvider } from "@/components/UndoToast";

type D = {
  greeting: string; name: string; today: string; summary: string; pendingTotal: number;
  inbox: Array<{ key: string; label: string; icon: string; href: string; count: number; bulk?: boolean; items: Array<{ id: string; title: string; owner: string | null; at: string; href: string; bulk?: boolean }> }>;
  gaps?: Gap[]; morning?: Morning | null;
  pulse: { today: { active: number; reps: number }; quality: { week: number; lastWeek: number; visits: number }; coverage: Array<{ cls: string; total: number; visited: number }> };
  team: RepToday[];
  daily: Array<{ day: string; visits: number; quality: number | null; red: number }>;
  insights: Array<{ tone: string; icon: string; title: string; text: string; href: string }>;
  activity: Array<{ kind: string; at: string; who: string; what: string; href: string }>;
};
const card = "rounded-[24px] bg-[var(--surface)]";
const rel = (d: string) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 1 ? "الآن" : m < 60 ? `منذ ${m} د` : m < 1440 ? `منذ ${Math.floor(m / 60)} س` : m < 2880 ? "أمس" : `منذ ${Math.floor(m / 1440)} يوم`; };
const TONE: Record<string, string> = { red: "border-r-[var(--danger)] bg-[var(--surface-2)]", amber: "border-r-[var(--warn)] bg-[var(--surface-2)]", green: "border-r-[var(--accent-strong)] bg-[var(--surface-2)]", blue: "border-r-[var(--accent)] bg-[var(--surface-2)]" };
const ACT: Record<string, string> = { visit: "🩺", plan: "🗓️", file: "📄", sign: "🖋️", signreq: "📨" };
const actIcon = (k: string) => ACT[k] ? <GlyphIcon g={ACT[k]} chip size={16} box={32} /> : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-2)] text-sm">•</span>;

function useCount(v: number) {
  const [n, setN] = useState(0); const from = useRef(0);
  useEffect(() => { const s = from.current, start = performance.now(); let raf = 0; const step = (t: number) => { const p = Math.min(1, (t - start) / 700); const e = 1 - Math.pow(1 - p, 3); setN(Math.round(s + (v - s) * e)); if (p < 1) raf = requestAnimationFrame(step); else from.current = v; }; raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf); }, [v]);
  return n;
}
const Num = ({ v }: { v: number }) => <>{useCount(v)}</>;
/* Calm look for the dashboard: one-colour soft icons, no looping or hover motion, short transitions only. */
const CALM = `
.calm .dz-ico{background:var(--accent-soft)!important;color:var(--accent-text)!important}
.calm .dz-ico .es-ico-line>*{animation:none!important;stroke-dashoffset:0!important}
.calm .dz-ico .es-ico-duo{animation:none!important}
.calm .dz-live::after,.calm .animate-ping,.calm .dp-first{animation:none!important}
.calm .group:hover .es-ico,.calm .dz-tile:hover .es-ico{animation:none!important}
.calm .group:hover .dz-ico,.calm .dz-tile:hover .dz-ico{transform:none}
.calm .dz-in,.calm .dz-tile,.calm .es-card-in{animation-duration:.22s!important;animation-delay:0ms!important}
.calm .dz-bar,.calm .dz-grow-x,.calm .dz-reveal{animation-duration:.25s!important;animation-delay:0ms!important}
.calm .dz-card:hover,.calm .dz-tile:hover{transform:none;box-shadow:none}
.calm .dz-tile>span.absolute{background:var(--accent)!important}
.calm .dp-cta:hover{transform:none}
@media (prefers-reduced-motion:reduce){.calm *{animation:none!important;transition:none!important}}`;

export default function CommandCenter() { return <UndoProvider><Dash /></UndoProvider>; }

/**
 * The admin home. The owner's morning first: sales against target (the /sales views), the reps today, plans waiting for
 * approval; then the rest of the decisions, the visit picture and the activity. The sales manager gets the same page:
 * every block here reads data his scope allows (lib/manager-scope), and the owner-only inbox groups are filtered server-side.
 */
function Dash() {
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(false); const [grp, setGrp] = useState<string>(""); const [hover, setHover] = useState<number | null>(null);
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
  const box = d?.inbox.filter(x => x.key !== "plans") || [];
  useEffect(() => { if (d && (!grp || !box.some(g => g.key === grp))) setGrp(box[0]?.key || ""); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const [nx, setNx] = useState<number | null>(null);
  useEffect(() => { if (known) fetch("/api/smart", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => setNx(typeof j?.nextWeek?.withPlan === "number" ? j.nextWeek.withPlan : null)).catch(() => {}); }, [known]);
  const openPalette = () => window.dispatchEvent(new Event("open-command-palette"));
  if (err && !d) return <div className={`${card} mt-4 p-8 text-center`}><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]"><Icon name="warn" size={28} /></div><div className="mt-2 font-semibold">تعذر تحميل لوحة القيادة</div><button onClick={() => void load()} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)]">إعادة المحاولة</button></div>;
  if (!d) return <div className="mt-4 space-y-4"><div className="h-28 animate-pulse rounded-[28px] bg-[var(--surface)]" /><div className="h-64 animate-pulse rounded-[28px] bg-[var(--surface)]" /><div className="h-72 animate-pulse rounded-[28px] bg-[var(--surface)]" /></div>;

  const p = d.pulse; const g = box.find(x => x.key === grp);
  const plans = d.inbox.find(x => x.key === "plans")?.items || [];
  const boxTotal = box.reduce((s, x) => s + x.count, 0);
  const qDelta = p.quality.lastWeek ? p.quality.week - p.quality.lastWeek : 0;
  const maxDay = Math.max(1, ...d.daily.map(x => x.visits));
  const topDay = d.daily.reduce((m, x, k) => x.visits > (d.daily[m]?.visits ?? -1) ? k : m, 0);
  const dateLabel = new Date(`${d.today}T12:00:00`).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "long" });
  const hasSales = !!team && ((team.total.target.amount ?? 0) > 0 || (team.total.sales.amount ?? 0) > 0);
  const sec = [...(hasSales ? [["#dash-sales", "المبيعات"]] : []), ["#dash-team", "المناديب"], ...(plans.length ? [["#dash-plans", "الخطط"]] : []), ...(boxTotal ? [["#inbox", "القرارات"]] : []), ["#dash-visits", "الزيارات"]] as Array<[string, string]>;

  const header = <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
    <div className="min-w-0"><div className="text-[13px] text-[var(--muted)]">{dateLabel}</div><h1 className="mt-1 text-[26px] font-semibold leading-tight tracking-tight text-[var(--ink)] sm:text-[30px]">{d.greeting}، {d.name}</h1><p className="mt-1.5 text-sm text-[var(--muted)]">{d.summary}</p></div>
    <div className="flex min-w-0 items-center gap-2">
      <nav aria-label="أقسام الصفحة" className="es-tabs min-w-0 flex-1 lg:flex-none">{sec.map(([href, l], i) => <a key={href} href={href} aria-current={i === 0 ? "true" : undefined} className="es-tabpill">{l}</a>)}</nav>
      <button type="button" onClick={openPalette} aria-label="بحث سريع" className="es-iconbtn h-[38px] w-[38px] rounded-[12px] lg:hidden"><Icon name="search" size={18} /></button>
    </div>
  </section>;

  // the sales chip of the health score reads the same team total as «المبيعات مقابل التارجت»
  const tt = team?.total, tgt = tt?.target.amount ?? 0;
  const hIn: HealthIn = { salesPct: tgt > 0 ? Math.round((tt!.sales.amount ?? 0) / tgt * 100) : null, expectedPct: tgt > 0 ? (tt!.due.amount ?? 0) / tgt * 100 : null, coverage: p.coverage, quality: p.quality.visits ? p.quality.week : null };
  const aIn: ActionIn = { manager: mgr, reps: p.today.reps, withPlan: nx, pendingTotal: d.pendingTotal, insights: d.insights, morning: d.morning || null };

  /* ───────── KPI tiles ───────── */
  const qSeries = d.daily.filter(x => x.quality !== null).map(x => x.quality as number);
  const last7 = d.daily.slice(-7).reduce((s, x) => s + x.visits, 0), prev7 = d.daily.slice(-14, -7).reduce((s, x) => s + x.visits, 0);
  const wDelta = prev7 ? Math.round((last7 - prev7) / prev7 * 100) : null;
  const covT = p.coverage.reduce((s, c) => s + c.total, 0), covV = p.coverage.reduce((s, c) => s + c.visited, 0);
  const covA = p.coverage.find(c => c.cls === "A");
  const sign = (n: number, suf = "") => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}${suf}`;
  const tone = (n: number | null) => n === null || n === 0 ? "flat" as const : n > 0 ? "up" as const : "down" as const;
  const tiles = <>
    <KpiTile href="/visits?tab=visits" label="زيارات آخر 7 أيام" delay={60} live={p.today.active > 0}
      value={<Num v={last7} />} unit="زيارة" spark={d.daily.map(x => x.visits)}
      delta={wDelta !== null ? { label: "عن الأسبوع السابق", value: sign(wDelta, "%"), tone: tone(wDelta) } : { label: "عن الأسبوع السابق", value: "—", tone: "flat" }} />
    <KpiTile href="/visits?tab=insights" label="جودة الزيارات" delay={120}
      value={<Num v={p.quality.week} />} unit="/100" spark={qSeries}
      delta={p.quality.lastWeek > 0 ? { label: "عن الأسبوع السابق", value: sign(qDelta), tone: tone(qDelta) } : { label: `آخر 7 أيام · ${p.quality.visits} زيارة`, tone: "flat" }} />
    <div className="col-span-2 grid xl:col-span-1"><KpiTile href="/plans?tab=coverage" label="تغطية الأطباء" delay={180}
      value={<Num v={covT ? Math.round(covV / covT * 100) : 0} />} unit="%"
      delta={covA ? { label: "زيارات فئة A", value: `${covA.visited}/${covA.total}`, tone: covA.total && covA.visited / covA.total >= 0.5 ? "up" : "flat" } : undefined}
      foot={p.coverage.filter(c => c.cls !== "A").map(c => `زيارات فئة ${c.cls}: ${c.visited}/${c.total}`).join(" · ") || "هذا الشهر"} /></div>
  </>;

  /* ───────── Visits panel (bar chart) ───────── */
  const hv = hover !== null ? d.daily[hover] : null;
  const visits = <section id="dash-visits" className={`${card} dz-in scroll-mt-24 flex flex-col p-5 sm:p-6`} style={{ "--d": "260ms" } as React.CSSProperties}>
    <div className="flex items-start justify-between gap-2"><div><h2 className="es-card-title">الزيارات</h2><div className="es-card-sub mt-0.5">آخر 14 يومًا</div></div><Link href="/visits" aria-label="لوحة متابعة الزيارات" className="es-iconbtn es-iconbtn-sm"><Icon name="filter" size={16} /></Link></div>
    <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
      <div>{hv ? <Delta label={new Date(`${hv.day}T12:00:00`).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "short" })} value={hv.quality !== null ? `جودة ${hv.quality}` : undefined} tone={hv.red ? "down" : "up"} /> : <Delta label="أعلى يوم" value={String(d.daily[topDay]?.visits ?? 0)} />}
        <div className="mt-2 flex items-baseline"><span className="es-num es-num-md">{hv ? hv.visits : d.daily.reduce((s, x) => s + x.visits, 0)}</span><span className="es-unit">{hv ? `زيارة${hv.red ? ` · ${hv.red} تنبيه` : ""}` : "زيارة"}</span></div></div>
    </div>
    <div className="mt-4 flex h-44 items-end gap-1 sm:gap-1.5" onMouseLeave={() => setHover(null)}>{d.daily.map((x, k) => { const on = x.day === d.today || k === topDay; return <Link key={x.day} href={`/visits?tab=visits&day=${x.day}`} onMouseEnter={() => setHover(k)} onFocus={() => setHover(k)} onBlur={() => setHover(null)} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" aria-label={`${x.day}: ${x.visits} زيارة`}>
      <div className={`dz-bar relative w-full max-w-8 transition-opacity ${on ? "es-bar es-bar-on" : "es-bar"}`} style={{ height: `${x.visits ? Math.max(8, x.visits / maxDay * 100) : 3}%`, opacity: hover === null || hover === k ? 1 : 0.5, "--d": `${300 + k * 35}ms` } as React.CSSProperties}>{x.red > 0 && <span className="absolute -top-2.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-[var(--danger)]" />}</div>
      <span className={`text-[10px] ${x.day === d.today ? "font-semibold text-[var(--ink)]" : "text-[var(--muted)]"}`}>{x.day === d.today ? "اليوم" : new Date(`${x.day}T12:00:00`).toLocaleDateString(L, { day: "numeric" })}</span>
    </Link>; })}</div>
  </section>;

  /* ───────── everything else waiting for a decision (plans have their own block above) ───────── */
  const inbox = <section id="inbox" className={`${card} dz-in scroll-mt-24 overflow-hidden`} style={{ "--d": "360ms" } as React.CSSProperties}>
    <div className="flex items-start justify-between p-5 pb-3 sm:px-6"><div className="flex items-center gap-2"><h2 className="es-card-title">بانتظار قرارك</h2><span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-ink)]">{boxTotal}</span></div>{g && <Link href={g.href} aria-label="فتح الكل" className="es-iconbtn es-iconbtn-sm"><Icon name="expand" size={16} /></Link>}</div>
    <div className="es-tabs px-5 pb-3 sm:px-6">{box.map(x => <button key={x.key} onClick={() => setGrp(x.key)} aria-pressed={grp === x.key} className="es-tabpill !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]"><GlyphIcon g={x.icon} size={14} />{x.label}<span className="rounded-full bg-[var(--surface)] px-1.5 text-[10.5px]">{x.count}</span></button>)}</div>
    {g && <InboxList key={g.key} g={g} onDone={() => void load()} />}
  </section>;

  // the first red insight is already a «ابدأ من هنا» action
  const firstRed = d.insights.find(x => x.tone === "red");
  const shownInsights = d.insights.filter(x => x !== firstRed);
  const insights = shownInsights.length > 0 && <section className={`${card} dz-in p-5`} style={{ "--d": "380ms" } as React.CSSProperties}>
    <h2 className="es-card-title mb-3">يستحق انتباهك</h2>
    <div className="space-y-2">{shownInsights.map((x, k) => <Link key={k} href={x.href} className={`block rounded-2xl border-r-[3px] p-3 transition hover:translate-x-[-2px] ${TONE[x.tone]}`}><div className="flex items-center gap-3"><GlyphIcon g={x.icon} chip size={18} box={34} /><div><div className="text-sm font-semibold text-[var(--ink)]">{x.title}</div><div className="mt-0.5 text-[11px] leading-5 text-[var(--muted)]">{x.text}</div></div></div></Link>)}</div>
  </section>;

  const activity = <section className={`${card} dz-in p-5`} style={{ "--d": "460ms" } as React.CSSProperties}>
    <h2 className="es-card-title mb-3">آخر النشاط</h2>
    <div className="grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-2">{d.activity.map((a, k) => <Link key={k} href={a.href} className={`min-w-0 items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-[var(--surface-2)] ${k >= 6 ? "hidden md:flex" : "flex"}`}>{actIcon(a.kind)}<div className="min-w-0 flex-1 truncate text-sm"><span className="font-medium">{a.who}</span> <span className="text-[var(--muted)]" dir="auto">{a.what}</span></div><span className="shrink-0 text-[10px] text-[var(--muted)]">{rel(a.at)}</span></Link>)}</div>
  </section>;

  const gapsCard = d.gaps && d.gaps.length > 0 ? <GapsCard gaps={d.gaps} onDone={() => void load()} /> : null;
  const side = (gapsCard || insights) && <div className="flex flex-col gap-4 lg:gap-5">{gapsCard}{insights}</div>;
  const decisions = boxTotal ? <div className="grid gap-4 lg:gap-5 xl:grid-cols-[1.5fr_1fr]">{inbox}{side}</div> : side;

  return <div className="calm flex flex-col gap-4 pb-24 lg:gap-5 lg:pb-6">
    <style>{CALM}</style>
    {header}
    <div className="grid gap-4 lg:gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:items-start">
      {team && hasSales && <SalesTarget month={month} team={team} products={prods} owner={!mgr} />}
      <RepsToday team={d.team} />
    </div>
    <PlansToApprove items={plans} onDone={() => void load()} />
    <StartHere input={aIn} today={d.today} onDone={() => void load()} />
    {decisions}
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:gap-5 xl:grid-cols-3">{tiles}</div>
    <div className="grid gap-4 lg:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"><HealthHero h={hIn} />{visits}</div>
    <AdminSmartBoard />
    {activity}
    <QuickFab mgr={mgr} />
  </div>;
}
