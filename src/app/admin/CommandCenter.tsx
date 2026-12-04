"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { GlyphIcon, Icon } from "@/components/Icon";
import type { DaftraPulse } from "@/lib/dash-daftra";
import type { Gap } from "@/lib/data-gaps";
import type { Morning } from "@/lib/morning-summary";
import { GapsCard, InboxList } from "./HomeExtras";
import { CCard, Delta, HealthHero, Helix, KpiTile, QuickFab, SoftArea, StartHere } from "./DashParts";
import { useAccent } from "@/lib/use-accent";
import NotificationsBell from "@/components/NotificationsBell";
import type { ActionIn, HealthIn } from "@/lib/dash-health";
import AdminSmartBoard from "@/components/smart/AdminSmartBoard";
import { UndoProvider } from "@/components/UndoToast";
import Sheet, { btnPrimary, btnGhost } from "@/components/Sheet";

type D = {
  greeting: string; name: string; today: string; summary: string; pendingTotal: number;
  inbox: Array<{ key: string; label: string; icon: string; href: string; count: number; bulk?: boolean; items: Array<{ id: string; title: string; owner: string | null; at: string; href: string; bulk?: boolean }> }>;
  gaps?: Gap[]; morning?: Morning | null;
  pulse: { today: { visits: number; planned: number; done: number; active: number; reps: number; red: number }; quality: { week: number; lastWeek: number; visits: number; bands: { excellent: number; good: number; weak: number } };
    sales: { target: number; actual: number; forecast: number; pace: number; annual: number; ytd: number }; coverage: Array<{ cls: string; total: number; visited: number }> };
  team: Array<{ rep_id: string; rep_name: string; state: string; visits: number; planned: number; done: number; avgQuality: number | null; sinceMin: number | null; redFlags: number }>;
  daily: Array<{ day: string; visits: number; quality: number | null; red: number }>;
  insights: Array<{ tone: string; icon: string; title: string; text: string; href: string }>;
  activity: Array<{ kind: string; at: string; who: string; what: string; href: string }>;
};
const L = "ar-EG-u-nu-latn";
const card = "es-cc-card rounded-[24px] bg-[var(--surface)]";
const mgrFlag = (x: { manager?: boolean } | object) => !!(x as { manager?: boolean }).manager;
const initialsOf = (n: string) => n.split(/\s+/).map(x => x[0]).slice(0, 2).join("").toUpperCase();
const mins = (m: number) => m < 1 ? "الآن" : m < 60 ? `منذ ${m} د` : m < 1440 ? `منذ ${Math.floor(m / 60)} س` : `منذ ${Math.floor(m / 1440)} يوم`;
const short = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n));
const rel = (d: string) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 1 ? "الآن" : m < 60 ? `منذ ${m} د` : m < 1440 ? `منذ ${Math.floor(m / 60)} س` : m < 2880 ? "أمس" : `منذ ${Math.floor(m / 1440)} يوم`; };
const qColor = (q: number | null) => q === null ? "#dce5e6" : q >= 75 ? "#6cc0a8" : q >= 50 ? "#e6c27a" : "#e8b49c";
const STATE: Record<string, [string, string]> = { active: ["نشط", "bg-emerald-500"], paused: ["متوقف", "bg-amber-500"], done: ["أنهى ✓", "bg-sky-500"], idle: ["لم يسجّل", "bg-slate-300"] };
const TONE: Record<string, string> = { red: "border-r-[#c25550] bg-[var(--surface-2)]", amber: "border-r-[#d39a3c] bg-[var(--surface-2)]", green: "border-r-[#5cb89a] bg-[var(--surface-2)]", blue: "border-r-[#5b9bd5] bg-[var(--surface-2)]" };
const ACT: Record<string, string> = { visit: "🩺", plan: "🗓️", file: "📄", sign: "🖋️", signreq: "📨" };
const actIcon = (k: string) => ACT[k] ? <GlyphIcon g={ACT[k]} chip size={16} box={32} /> : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg)] text-sm">•</span>;

function useCount(v: number) {
  const [n, setN] = useState(0); const from = useRef(0);
  useEffect(() => { const s = from.current, start = performance.now(); let raf = 0; const step = (t: number) => { const p = Math.min(1, (t - start) / 700); const e = 1 - Math.pow(1 - p, 3); setN(Math.round(s + (v - s) * e)); if (p < 1) raf = requestAnimationFrame(step); else from.current = v; }; raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf); }, [v]);
  return n;
}
const Num = ({ v, className = "", fmt = false }: { v: number; className?: string; fmt?: boolean }) => { const n = useCount(v); return <span className={className}>{fmt ? n.toLocaleString("en-US") : n}</span>; };
/* Calm look for the dashboard: one-colour soft icons, no looping or hover motion, short transitions only. */
const CALM = `
.calm .dz-ico{background:var(--sky-light)!important;color:var(--navy)!important}
.calm .dz-ico .es-ico-line>*{animation:none!important;stroke-dashoffset:0!important}
.calm .dz-ico .es-ico-duo{animation:none!important}
.calm .dz-live::after,.calm .animate-ping,.calm .dp-first{animation:none!important}
.calm .group:hover .es-ico,.calm .dz-tile:hover .es-ico{animation:none!important}
.calm .group:hover .dz-ico,.calm .dz-tile:hover .dz-ico{transform:none}
.calm .dz-in,.calm .dz-tile,.calm .es-card-in{animation-duration:.22s!important;animation-delay:0ms!important}
.calm .dz-bar,.calm .dz-grow-x,.calm .dz-reveal{animation-duration:.25s!important;animation-delay:0ms!important}
.calm .dz-card:hover,.calm .dz-tile:hover{transform:none;box-shadow:none}
.calm .dz-tile>span.absolute{background:var(--navy)!important}
.calm .dp-cta:hover{transform:none}
@media (prefers-reduced-motion:reduce){.calm *{animation:none!important;transition:none!important}}`;
const MON = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const mFull = (m: string) => `${MON[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
/** Interactive 12-month area chart (newest on the left to read RTL); line draws in, hover shows each month. */
function Area({ data, labels, color, hover, setHover }: { data: number[]; labels: string[]; color: string; hover: number | null; setHover: (i: number | null) => void }) {
  const n = data.length, max = Math.max(1, ...data), min = Math.min(0, ...data), span = max - min || 1;
  const X = (i: number) => n < 2 ? 50 : 100 - i / (n - 1) * 100, Y = (v: number) => 4 + (1 - (v - min) / span) * 88;
  const pts = data.map((v, i) => [X(i), Y(v)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const area = `${line} L${pts[n - 1]?.[0] ?? 0},${Y(min)} L${pts[0]?.[0] ?? 100},${Y(min)} Z`;
  const gid = "g-area";
  return <div className="relative mb-6 mt-2 h-40 select-none" onMouseLeave={() => setHover(null)}>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity=".22" /><stop offset="100%" stopColor={color} stopOpacity="0" /></linearGradient>
        <clipPath id={`c${gid}`}><rect className="dz-reveal" x="0" y="-5" width="100" height="110" /></clipPath></defs>
      {[25, 50, 75].map(y => <line key={y} x1="0" x2="100" y1={y} y2={y} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
      {min < 0 && <line x1="0" x2="100" y1={Y(0)} y2={Y(0)} stroke="#c92f36" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      <g clipPath={`url(#c${gid})`}><path d={area} fill={`url(#${gid})`} /><path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></g>
      {hover !== null && <line x1={X(hover)} x2={X(hover)} y1="0" y2="100" stroke={color} strokeOpacity=".35" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
    </svg>
    {hover !== null && pts[hover] && <span className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--surface)]" style={{ left: `${pts[hover][0]}%`, top: `${pts[hover][1]}%`, background: color }} />}
    <div className="absolute inset-0 flex">{data.map((_, i) => <Link key={i} href="/sales?tab=sales" aria-label={labels[i]} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} className="h-full flex-1" />)}</div>
    <div className="absolute -bottom-5 inset-x-0 flex justify-between text-[9px] text-[var(--muted)]">{labels.map((l, i) => <span key={l} className={`w-0 whitespace-nowrap ${i % 2 ? "invisible sm:visible" : ""} ${hover === i ? "font-semibold text-[var(--ink)]" : ""}`} style={{ direction: "rtl" }}>{MON[Number(l.slice(5, 7)) - 1].slice(0, 3)}</span>)}</div>
  </div>;
}
export default function CommandCenter() { return <UndoProvider><Dash /></UndoProvider>; }

function Dash() {
  const [pop, setPop] = useState<"" | "visits">(""); const [rep, setRep] = useState<D["team"][number] | null>(null);
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(false); const [grp, setGrp] = useState<string>(""); const [hover, setHover] = useState<number | null>(null);
  const [f, setF] = useState<DaftraPulse | null>(null); const ser = "sales"; const [fh, setFh] = useState<number | null>(null);
  const load = async () => { try { const r = await fetch("/api/admin/dashboard", { cache: "no-store" }); if (!r.ok) throw 0; const j = await r.json(); setD(j); setErr(false); } catch { setErr(true); } };
  const loadF = async () => { try { const r = await fetch("/api/admin/dashboard/daftra", { cache: "no-store" }); if (r.ok) setF(await r.json()); else setF({ configured: false }); } catch { /* keep last */ } };
  const isMgr = !!(d as { manager?: boolean } | null)?.manager, known = !!d;
  const isMgrRef = useRef(false); useEffect(() => { isMgrRef.current = isMgr; }, [isMgr]);
  useEffect(() => { if (known && !isMgr) void loadF(); }, [known, isMgr]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") { void load(); if (!isMgrRef.current) void loadF(); } }, 120000); return () => clearInterval(t); }, []);
  useEffect(() => { if (d && (!grp || !d.inbox.some(g => g.key === grp))) setGrp(d.inbox[0]?.key || ""); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const [nx, setNx] = useState<number | null>(null);
  const accent = useAccent(); const [ccSec, setCcSec] = useState("#dash-today");
  useEffect(() => { if (known) fetch("/api/smart", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => setNx(typeof j?.nextWeek?.withPlan === "number" ? j.nextWeek.withPlan : null)).catch(() => {}); }, [known]);
  const openPalette = () => window.dispatchEvent(new Event("open-command-palette"));
  if (err && !d) return <div className={`${card} mt-4 p-8 text-center`}><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-500"><Icon name="warn" size={28} /></div><div className="mt-2 font-bold">تعذر تحميل لوحة القيادة</div><button onClick={() => void load()} className="mt-3 rounded-xl bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white">إعادة المحاولة</button></div>;
  if (!d) return <div className="mt-4 space-y-4"><div className="h-28 animate-pulse rounded-[28px] bg-white" /><div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{[0, 1, 2, 3].map(i => <div key={i} className="h-40 animate-pulse rounded-[28px] bg-white" />)}</div><div className="h-72 animate-pulse rounded-[28px] bg-white" /></div>;

  const p = d.pulse; const g = d.inbox.find(x => x.key === grp);
  const qDelta = p.quality.lastWeek ? p.quality.week - p.quality.lastWeek : 0;
  const maxDay = Math.max(1, ...d.daily.map(x => x.visits));
  const topDay = d.daily.reduce((m, x, k) => x.visits > (d.daily[m]?.visits ?? -1) ? k : m, 0);
  const dateLabel = new Date(`${d.today}T12:00:00`).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "long" });
  const sec = [["#dash-today", "اليوم"], ["#dash-visits", "الزيارات"], ...(!mgrFlag(d) ? [["#dash-money", "المبيعات"]] : []), ["#inbox", "القرارات"], ["#dash-team", "الفريق"]] as Array<[string, string]>;

  const header = <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
    <div className="min-w-0"><div className="text-[13px] text-[var(--muted)]">{dateLabel}</div><h1 className="mt-1 text-[26px] font-semibold leading-tight tracking-tight text-[var(--ink)] sm:text-[30px]">{d.greeting}، {d.name}</h1><p className="mt-1.5 text-sm text-[var(--muted)]">{d.summary}</p></div>
    <div className="flex min-w-0 items-center gap-2">
      <nav aria-label="أقسام الصفحة" className="es-tabs min-w-0 flex-1 lg:flex-none">{sec.map(([href, l], i) => <a key={href} href={href} aria-current={i === 0 ? "true" : undefined} className="es-tabpill">{l}</a>)}</nav>
      <button type="button" onClick={openPalette} aria-label="بحث سريع" className="es-iconbtn h-[38px] w-[38px] rounded-[12px] lg:hidden"><Icon name="search" size={18} /></button>
    </div>
  </section>;

  const mgr0 = !!(d as { manager?: boolean }).manager;
  const hIn: HealthIn = { salesPct: !mgr0 && f?.configured && f.plan?.target_revenue ? Math.round(f.mtd.sales / f.plan.target_revenue * 100) : null, expectedPct: f?.configured ? f.day / f.days_in_month * 100 : null, coverage: p.coverage, quality: p.quality.visits ? p.quality.week : null };
  const aIn: ActionIn = { manager: mgr0, reps: p.today.reps, withPlan: nx, pendingTotal: d.pendingTotal, insights: d.insights, morning: d.morning || null };

  /* ───────── hero: the team today ───────── */
  const mgr = !!(d as { manager?: boolean } | null)?.manager;
  const execPct = p.today.planned ? Math.min(100, Math.round(p.today.done / p.today.planned * 100)) : null;
  const shownTeam = d.team.slice(0, 5);
  const hero = <section id="dash-today" className="es-card es-hero dz-in flex scroll-mt-24 flex-col col-span-2 xl:row-span-2" style={{ "--d": "0ms" } as React.CSSProperties} aria-labelledby="today-h">
    <div className="flex items-start justify-between gap-3">
      <div><h2 id="today-h" className="es-card-title">الفريق اليوم</h2><div className="es-card-sub mt-0.5">{dateLabel}</div></div>
      <button type="button" onClick={() => setPop("visits")} aria-label="زيارات اليوم لكل مندوب" className="es-iconbtn"><Icon name="expand" size={17} /></button>
    </div>
    <div className="mt-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <Delta label="زيارات اليوم" value={String(p.today.visits)} tone={p.today.visits ? "up" : "flat"} />
        <div className="mt-2 flex items-baseline"><Num v={p.today.planned ? p.today.done : p.today.visits} className="es-num es-num-xl" /><span className="es-unit text-[13px]">{p.today.planned ? `من ${p.today.planned} زيارة في الخطة` : "زيارة · لا توجد خطة معتمدة"}</span></div>
      </div>
      {shownTeam.length > 0 && <div className="flex items-center gap-1.5" aria-label="المناديب">{shownTeam.map((t, i) => { const [lbl, dot] = STATE[t.state] || STATE.idle; return <button key={t.rep_id} type="button" onClick={() => setRep(t)} title={`${t.rep_name} · ${lbl}`} aria-label={`${t.rep_name}: ${lbl}`} className={`relative flex h-11 w-11 items-center justify-center rounded-[14px] bg-[var(--surface)] text-[12px] font-semibold text-[var(--navy)] `}>{initialsOf(t.rep_name)}<span className={`absolute -bottom-0.5 -left-0.5 h-3 w-3 rounded-full border-2 border-[var(--surface)] ${dot}`} /></button>; })}{d.team.length > shownTeam.length && <span className="flex h-11 min-w-11 items-center justify-center rounded-[14px] bg-[var(--surface-2)] px-2 text-[12px] text-[var(--muted)]">+{d.team.length - shownTeam.length}</span>}</div>}
    </div>
    <div className="mt-6">
      <div className="es-capsule" role="img" aria-label={execPct === null ? "لا توجد خطة معتمدة اليوم" : `نُفّذ ${execPct}% من خطة اليوم`}><i className="dz-grow-x" style={{ width: `${execPct ?? 0}%` }} />
        {execPct !== null && <span className="absolute inset-y-0 flex items-center px-4 text-[13px] font-medium text-[var(--accent-ink)]" style={{ right: 0 }} dir="ltr">{execPct}%</span>}</div>
      {p.today.planned > 0 && <div className="mt-2 flex justify-between text-[11px] text-[var(--muted)]" dir="rtl"><span>0</span><span>{Math.round(p.today.planned / 2)}</span><span>{p.today.planned}</span></div>}
    </div>
    <div className="mt-auto grid grid-cols-3 gap-2 pt-5">
      <Link href="/visits?tab=visits" className="rounded-2xl bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] px-3 py-2.5 transition hover:bg-[var(--surface)]"><span className="es-delta" data-tone={p.today.active ? "up" : "flat"}>في الميدان الآن</span><div className="mt-1 text-[24px] font-light tabular-nums text-[var(--ink)]">{p.today.active}</div></Link>
      <Link href="/admin/reps" className="rounded-2xl bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] px-3 py-2.5 transition hover:bg-[var(--surface)]"><span className="es-delta" data-tone="flat">المناديب</span><div className="mt-1 text-[24px] font-light tabular-nums text-[var(--ink)]">{p.today.reps}</div></Link>
      <Link href="/visits?tab=insights" className="rounded-2xl bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] px-3 py-2.5 transition hover:bg-[var(--surface)]"><span className="es-delta" data-tone={p.today.red ? "down" : "flat"}>تنبيهات</span><div className={`mt-1 text-[24px] font-light tabular-nums ${p.today.red ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}>{p.today.red}</div></Link>
    </div>
  </section>;

  /* ───────── KPI tiles ───────── */
  const salesDelta = f?.configured && f.prev.sales ? Math.round((f.mtd.sales - f.prev.sales) / f.prev.sales * 100) : null;
  const planPct = f?.configured && f.plan?.target_revenue ? Math.round(f.mtd.sales / f.plan.target_revenue * 100) : null;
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
    {!mgr ? <KpiTile href="/sales?tab=sales" label="مبيعات الشهر" delay={120}
      value={f?.configured ? <Num v={Math.round(f.mtd.sales)} fmt /> : "—"} unit="ر.س" fit spark={f?.configured ? f.series.map(x => x.sales) : undefined}
      delta={salesDelta !== null ? { label: "عن الشهر السابق", value: sign(salesDelta, "%"), tone: tone(salesDelta) } : undefined}
      foot={f?.configured ? (planPct !== null ? `${planPct}% من المستهدف` : `${f.mtd.invoices} فاتورة · ${f.mtd.clients} عميل`) : f ? "دفترة غير مربوطة" : "جارٍ التحميل…"} />
      : <KpiTile href="#inbox" label="بانتظار قرارك" delay={120} value={<Num v={d.pendingTotal} />} unit="طلب" delta={{ label: "خطط وطلبات وتوقيعات", tone: d.pendingTotal ? "up" : "flat" }} />}
    <KpiTile href="/visits?tab=insights" label="جودة الزيارات" delay={180}
      value={<Num v={p.quality.week} />} unit="/100" spark={qSeries}
      delta={p.quality.lastWeek > 0 ? { label: "عن الأسبوع السابق", value: sign(qDelta), tone: tone(qDelta) } : { label: `آخر 7 أيام · ${p.quality.visits} زيارة`, tone: "flat" }} />
    <KpiTile href="/doctors?tab=insights" label="تغطية الأطباء" delay={240}
      value={<Num v={covT ? Math.round(covV / covT * 100) : 0} />} unit="%"
      delta={covA ? { label: "فئة A", value: `${covA.visited}/${covA.total}`, tone: covA.total && covA.visited / covA.total >= 0.5 ? "up" : "flat" } : undefined}
      foot={p.coverage.filter(c => c.cls !== "A").map(c => `فئة ${c.cls}: ${c.visited}/${c.total}`).join(" · ") || "هذا الشهر"} />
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

  /* ───────── Daftra sales panel ───────── */
  const SER: Record<string, [string, string]> = { sales: ["المبيعات", "var(--accent-strong)"] };
  const daftra = <section id="dash-money" className={`${card} dz-in scroll-mt-24 p-5 sm:p-6`} style={{ "--d": "320ms" } as React.CSSProperties}>
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="es-card-title">مبيعات دفترة</h2><div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[var(--muted)]">{f?.configured && <><span className={`h-1.5 w-1.5 rounded-full ${f.sync.running ? "animate-pulse bg-amber-500" : f.sync.ok === false ? "bg-red-500" : "bg-[var(--accent-strong)]"}`} />{f.sync.running ? "جارٍ التحديث من دفترة…" : f.sync.at ? `آخر تحديث ${rel(f.sync.at)}` : "لم يُحدَّث بعد"}</>}</div></div>
      <Link href="/sales" aria-label="فتح مبيعات دفترة" className="es-iconbtn es-iconbtn-sm"><Icon name="expand" size={16} /></Link></div>
    {!f ? <div className="mt-4 h-56 animate-pulse rounded-2xl bg-[var(--surface-2)]" /> : !f.configured ? <div className="mt-4 rounded-2xl bg-[var(--surface-2)] p-6 text-center text-sm text-[var(--muted)]">دفترة غير مربوطة على الخادم.</div> : <>
      <div className="mt-4"><Delta label={fh !== null ? mFull(f.series[fh].m) : "آخر 12 شهرًا"} value={planPct !== null ? `${planPct}%` : undefined} tone="up" />
        <div className="mt-2 flex items-baseline"><span className="es-num es-num-md">{(fh !== null ? f.series[fh][ser as "sales"] : f.series.reduce((s, x) => s + x[ser as "sales"], 0)).toLocaleString("en-US", { maximumFractionDigits: 0 })}</span><span className="es-unit">ر.س</span></div></div>
      {f.series.length >= 3 ? <Area key={ser} data={f.series.map(x => x[ser as "sales"])} labels={f.series.map(x => x.m)} color={SER[ser][1]} hover={fh} setHover={setFh} />
        : <div className="mt-3 rounded-2xl bg-[var(--surface-2)] p-4"><div className="grid grid-cols-1 gap-2">{([["sales", "المبيعات"]] as const).map(([key, lbl]) => { const v = f.series.reduce((a, x) => a + x[key], 0); const mx = Math.max(1, ...f.series.map(x => x.sales)); return <div key={key}><div className="text-[11px] text-[var(--muted)]">{lbl}</div><div className="text-base font-medium text-[var(--ink)]">{short(v)}</div><div className="mt-1.5 flex h-16 items-end rounded-xl bg-[var(--surface)] p-1"><div className="dz-bar es-bar es-bar-on w-full" style={{ height: `${Math.max(8, v / mx * 100)}%` }} /></div></div>; })}</div>
          <p className="mt-3 text-[11px] text-[var(--muted)]">سيظهر الرسم الشهري عند اكتمال 3 أشهر من بداية الدفاتر ({f.series[0] ? mFull(f.series[0].m) : "هذا الشهر"}).</p></div>}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Link href="/sales?tab=plan" className="group rounded-2xl bg-[var(--surface-2)] p-3.5 transition hover:bg-[var(--surface-3)]">
          <div className="text-[12px] text-[var(--muted)]">هذا الشهر حتى اليوم</div>
          {f.plan?.target_revenue ? <><div className="mt-1 text-sm font-medium text-[var(--ink)]">{short(f.mtd.sales)} <span className="font-normal text-[var(--muted)]">من هدف {short(f.plan.target_revenue)}</span></div>
            <div className="relative mt-2 h-2 overflow-hidden rounded-full bg-[var(--surface)]"><div className="dz-grow-x h-full rounded-full" style={{ width: `${Math.min(100, planPct || 0)}%`, background: (planPct || 0) >= f.day / f.days_in_month * 100 ? "var(--accent-strong)" : "#e99608" }} /><span className="absolute inset-y-0 w-0.5 bg-[var(--ink)]/50" style={{ right: `${f.day / f.days_in_month * 100}%` }} title="موقعك المفترض اليوم" /></div>
            <div className="mt-1.5 text-[11px] text-[var(--muted)]">الخط = ما يُفترض بلوغه اليوم · بالمعدل نفسه ستُغلق عند {short(f.run_rate)}</div></>
            : <><div className="mt-1 text-sm font-medium text-[var(--ink)]">{short(f.mtd.sales)} <span className="font-normal text-[var(--muted)]">· بالمعدل نفسه {short(f.run_rate)}</span></div><div className="mt-1.5 text-[11.5px] font-medium text-[var(--accent-text)]">أنشئ خطة الشهر وحدّد هدفًا ‹</div></>}
        </Link>
        <div className="rounded-2xl bg-[var(--surface-2)] p-3.5"><div className="mb-2 text-[12px] text-[var(--muted)]">الأكثر مبيعًا هذا الشهر</div>
          {f.top_products.length ? <div className="space-y-2">{f.top_products.slice(0, 4).map((x, k) => <Link key={x.name} href="/sales?tab=sales" className="block text-[11.5px] hover:opacity-80"><div className="flex justify-between gap-2"><span className="truncate font-medium" dir="auto">{x.name}</span><span className="shrink-0 text-[var(--muted)]">{Math.round(x.qty)} قطعة</span></div><div className="es-track mt-1 !h-1"><i className="dz-grow-x" style={{ width: `${x.net / (f.top_products[0].net || 1) * 100}%`, animationDelay: `${k * 80}ms` }} /></div></Link>)}</div>
            : <div className="py-3 text-center text-[11px] text-[var(--muted)]">لا توجد فواتير هذا الشهر بعد</div>}</div>
      </div>
    </>}
  </section>;

  /* ───────── System shortcuts (everything one tap away) ───────── */
  const inbox = <section id="inbox" className={`${card} dz-in scroll-mt-24 overflow-hidden`} style={{ "--d": "360ms" } as React.CSSProperties}>
    <div className="flex items-start justify-between p-5 pb-3 sm:px-6"><div className="flex items-center gap-2"><h2 className="es-card-title">بانتظار قرارك</h2>{d.pendingTotal > 0 && <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-ink)]">{d.pendingTotal}</span>}</div>{g && <Link href={g.href} aria-label="فتح الكل" className="es-iconbtn es-iconbtn-sm"><Icon name="expand" size={16} /></Link>}</div>
    {!d.inbox.length ? <div className="px-5 pb-8 pt-4 text-center"><div className="es-pop mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600"><Icon name="sparkle" size={30} /></div><div className="mt-2 font-extrabold text-[var(--navy)]">لا يوجد ما ينتظرك</div><div className="text-sm text-[var(--muted)]">تمت مراجعة جميع الخطط والطلبات والتوقيعات</div></div> : <>
      <div className="es-tabs px-5 pb-3 sm:px-6">{d.inbox.map(x => <button key={x.key} onClick={() => setGrp(x.key)} aria-pressed={grp === x.key} className="es-tabpill !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]"><GlyphIcon g={x.icon} size={14} />{x.label}<span className="rounded-full bg-[var(--surface)] px-1.5 text-[10.5px]">{x.count}</span></button>)}</div>
      {g && <InboxList key={g.key} g={g} onDone={() => void load()} />}
    </>}
  </section>;

  const firstRed = d.insights.find(x => x.tone === "red");
  const shownInsights = d.insights.filter(x => x !== firstRed);
  const insights = <section className={`${card} dz-in p-5`} style={{ "--d": "380ms" } as React.CSSProperties}>
    <h2 className="es-card-title mb-3">يستحق انتباهك</h2>
    {shownInsights.length ? <div className="space-y-2">{shownInsights.map((x, k) => <Link key={k} href={x.href} className={`block rounded-2xl border-r-[3px] p-3 transition hover:translate-x-[-2px] ${TONE[x.tone]}`}><div className="flex items-center gap-3"><GlyphIcon g={x.icon} chip size={18} box={34} /><div><div className="text-sm font-semibold text-[var(--ink)]">{x.title}</div><div className="mt-0.5 text-[11px] leading-5 text-[var(--muted)]">{x.text}</div></div></div></Link>)}</div>
      : <div className="rounded-2xl bg-[var(--surface-2)] p-4 text-center text-sm text-[var(--ink-soft)]"><span className="es-delta">كل شيء على ما يرام — لا توجد ملاحظات مهمة الآن</span></div>}
  </section>;

  const team = <section id="dash-team" className={`${card} scroll-mt-24 p-5 sm:p-6`}>
    <div className="mb-3 flex items-start justify-between"><div><h2 className="es-card-title">المناديب اليوم</h2><div className="es-card-sub mt-0.5">التقدّم في خطة اليوم وجودة الزيارات</div></div><Link href="/visits" aria-label="لوحة المتابعة" className="es-iconbtn es-iconbtn-sm"><Icon name="expand" size={16} /></Link></div>
    <div className="space-y-1">{d.team.map(t => { const [lbl, dot] = STATE[t.state] || STATE.idle; return <button type="button" key={t.rep_id} onClick={() => setRep(t)} className="w-full text-right flex items-center gap-3 rounded-2xl px-2 py-2.5 transition hover:bg-[var(--surface-2)]">
      <div className="relative"><div className="flex h-10 w-10 items-center justify-center rounded-[13px] bg-[var(--surface-2)] text-xs font-semibold text-[var(--navy)]">{initialsOf(t.rep_name)}</div><span className={`absolute -bottom-0.5 -left-0.5 h-3 w-3 rounded-full border-2 border-[var(--surface)] ${dot} ${t.state === "active" ? "animate-pulse" : ""}`} /></div>
      <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="truncate text-sm font-medium">{t.rep_name}</span>{t.redFlags > 0 && <span className="flex items-center gap-0.5 text-[10px] font-bold text-red-600"><Icon name="flag" size={11} />{t.redFlags}</span>}</div>
        <div className="mt-1 flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-3)]"><div className="h-full rounded-full bg-[var(--accent-strong)] transition-all duration-1000" style={{ width: `${t.planned ? Math.min(100, t.done / t.planned * 100) : t.visits ? 100 : 0}%`, opacity: t.planned ? 1 : 0.35 }} /></div><span className="w-24 text-left text-[10px] text-[var(--muted)]">{t.visits} زيارة{t.planned ? ` · ${t.done}/${t.planned}` : ""}</span></div></div>
      <span className="hidden w-16 text-center text-[10px] text-[var(--muted)] sm:block">{lbl}</span>
      <span className="flex h-8 w-10 items-center justify-center rounded-lg text-xs font-extrabold" style={{ background: t.avgQuality === null ? "#edf2f3" : `${qColor(t.avgQuality)}22`, color: t.avgQuality === null ? "#889799" : qColor(t.avgQuality) }}>{t.avgQuality ?? "—"}</span>
    </button>; })}</div>
  </section>;

  const activity = <section className={`${card} dz-in p-5`} style={{ "--d": "460ms" } as React.CSSProperties}>
    <h2 className="es-card-title mb-3">آخر النشاط</h2>
    <div className="grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-2">{d.activity.map((a, k) => <Link key={k} href={a.href} className={`min-w-0 items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-[var(--surface-2)] ${k >= 6 ? "hidden md:flex" : "flex"}`}>{actIcon(a.kind)}<div className="min-w-0 flex-1 truncate text-sm"><span className="font-medium">{a.who}</span> <span className="text-[var(--muted)]" dir="auto">{a.what}</span></div><span className="shrink-0 text-[10px] text-[var(--muted)]">{rel(a.at)}</span></Link>)}</div>
  </section>;

  const gapsCard = d.gaps && d.gaps.length > 0 ? <GapsCard gaps={d.gaps} onDone={() => void load()} /> : null;
  const decisions = d.inbox.length
    ? <div className="grid gap-4 lg:gap-5 xl:grid-cols-[1.5fr_1fr]">{inbox}<div className="flex flex-col gap-4 lg:gap-5">{gapsCard}{insights}</div></div>
    : <div className="flex flex-col gap-4 lg:gap-5">
        <div id="inbox" className="flex scroll-mt-24 items-center gap-3 rounded-[20px] bg-[var(--surface)] px-5 py-3.5 text-sm text-[var(--ink)]"><span className="es-delta">بانتظار قرارك: <b>تمت مراجعة كل شيء</b></span><span className="mr-auto text-[11.5px] text-[var(--muted)]">خطط وطلبات وتوقيعات</span></div>
        <div className={`grid gap-4 lg:gap-5 ${gapsCard ? "xl:grid-cols-2" : ""}`}>{gapsCard}{insights}</div>
      </div>;

  const repCard = rep && <Sheet title={rep.rep_name} onClose={() => setRep(null)} footer={<><Link href={`/admin/rep/${rep.rep_id}`} className={`${btnPrimary} flex flex-1 items-center justify-center`}>صفحة المندوب</Link><button type="button" className={btnGhost} onClick={() => setRep(null)}>إغلاق</button></>}>
    <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-[var(--sky-light)] p-4 text-[14px]">{([["الحالة", (STATE[rep.state] || STATE.idle)[0]], ["زيارات اليوم", String(rep.visits)], ["من خطة اليوم", rep.planned ? `${rep.done} من ${rep.planned}` : "لا توجد خطة"], ["جودة الزيارات", rep.avgQuality === null ? "—" : `${rep.avgQuality}/100`], ["آخر نشاط", rep.sinceMin === null ? "لا يوجد" : mins(rep.sinceMin)], ["تنبيهات", rep.redFlags ? `${rep.redFlags} زيارة عليها علامة` : "لا يوجد"]] as const).map(([a, b]) => <div key={a}><dt className="text-[12px] text-[var(--muted)]">{a}</dt><dd className="font-bold">{b}</dd></div>)}</dl>
    <div className="mt-4 grid grid-cols-2 gap-2"><Link href={`/visits?tab=visits&repId=${rep.rep_id}`} className="rounded-2xl border border-[var(--border)] px-3 py-3 text-center text-[13.5px] font-bold text-[var(--navy)] hover:bg-[var(--sky-light)]">زياراته</Link><Link href={`/plans?repId=${rep.rep_id}`} className="rounded-2xl border border-[var(--border)] px-3 py-3 text-center text-[13.5px] font-bold text-[var(--navy)] hover:bg-[var(--sky-light)]">خطته</Link></div>
  </Sheet>;
  const visitsPop = pop === "visits" && <Sheet title="زيارات اليوم" onClose={() => setPop("")} footer={<><Link href={`/visits?tab=visits&day=${d.today}`} className={`${btnPrimary} flex flex-1 items-center justify-center`}>كل زيارات اليوم</Link><button type="button" className={btnGhost} onClick={() => setPop("")}>إغلاق</button></>}>
    <p className="mb-3 text-[13px] text-[var(--muted)]">{p.today.visits} زيارة، و{p.today.active} مندوب نشط الآن{p.today.planned ? `، ${p.today.done} من ${p.today.planned} في الخطة` : ""}</p>
    <ul className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)]">{d.team.map(t => <li key={t.rep_id}><button type="button" onClick={() => { setPop(""); setRep(t); }} className="flex w-full items-center gap-3 px-4 py-3 text-right hover:bg-[var(--sky-light)]">
      <span className={`h-2.5 w-2.5 rounded-full ${(STATE[t.state] || STATE.idle)[1]}`} /><span className="min-w-0 flex-1 truncate font-bold">{t.rep_name}</span><span className="text-[13px] text-[var(--muted)]">{t.visits} زيارة</span>{t.planned > 0 && <b className="text-[13px]">{t.done}/{t.planned}</b>}</button></li>)}</ul>
  </Sheet>;

  /* ───────── option C ("aurora" preview): centred header, nav pills, breakdown cards ───────── */
  if (accent === "aurora") {
    const roleLabel = mgr ? "مدير المبيعات" : "مدير النظام";
    const redIns = d.insights.filter(x => x.tone === "red").length, gapsN = d.gaps?.length || 0;
    const cov = (cls: string) => { const c = p.coverage.find(x => x.cls === cls); return c ? `${c.visited}/${c.total}` : "—"; };
    const salesN = f?.configured ? Math.round(f.mtd.sales) : null;
    const pills: Array<[string, string, string]> = [["#dash-today", "اليوم", "dashboard"], ["#dash-visits", "الزيارات", "visits"], ...(!mgr ? [["#dash-money", "المبيعات", "sales"] as [string, string, string]] : []), ["#inbox", "القرارات", "tasks"], ["#dash-team", "الفريق", "reps"], ["/admin/reports", "التقارير", "reports"]];
    const profile = <Link href="/account" className="es-cc-card flex w-fit max-w-full items-center gap-3 rounded-full bg-[var(--surface)] py-1.5 pl-4 pr-1.5 transition hover:bg-[var(--field)]">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-medium text-[var(--ink)]" style={{ background: "linear-gradient(135deg,#6ab8ff,#cfa3f6)" }}>{initialsOf(d.name)}</span>
      <span className="min-w-0"><span className="block truncate text-[14px] text-[var(--ink)]">{d.name}</span><span className="block truncate text-[11.5px] text-[var(--muted)]">{roleLabel}</span></span>
      <span aria-hidden className="text-[12px] text-[var(--muted)]">⌄</span></Link>;
    const search = (wide: boolean) => <button type="button" onClick={openPalette} aria-label="بحث سريع" className={wide ? "es-cc-card flex h-[46px] items-center gap-2 rounded-full bg-[var(--surface)] px-4 text-[13px] text-[var(--muted)] transition hover:bg-[var(--field)]" : "cc-round es-cc-card"}><Icon name="search" size={18} />{wide && <span className="w-28 text-right">بحث</span>}{wide && <kbd className="rounded-md bg-[var(--surface-2)] px-1.5 text-[10px]" dir="ltr">Ctrl K</kbd>}</button>;
    const title = <div className="min-w-0 text-center"><h1 className="text-[30px] font-normal leading-tight tracking-tight text-[var(--ink)] sm:text-[40px]">لوحة القيادة</h1><p className="mt-1 text-[13px] text-[var(--muted)]">{dateLabel} · {d.summary}</p></div>;
    const weekCard = <Link href="/visits?tab=visits" className="es-cc-card dz-in flex min-h-[156px] sm:min-h-[196px] flex-col rounded-[26px] bg-[var(--surface)] p-5 transition-colors hover:bg-[var(--field)] sm:p-6" style={{ "--d": "260ms" } as React.CSSProperties}>
      <h3 className="cc-ctitle">زيارات الأسبوع</h3>
      <div className="mt-auto grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-3 pt-5">
        <div><div className="cc-big">{last7}</div><div className="mt-2 text-[12px] text-[var(--muted)]">آخر 7 أيام</div></div>
        <div className="pb-6"><SoftArea data={d.daily.map(x => x.visits)} h={60} /></div>
        <div className="text-left"><div className="text-[26px] font-light leading-none tabular-nums text-[var(--ink-soft)]" style={{ fontFamily: "var(--font-digits, inherit)" }}>{prev7}</div><div className="mt-2 text-[12px] text-[var(--muted)]">الأسبوع السابق</div></div>
      </div>
      {wDelta !== null && <div className="mt-3 text-center"><span className={`cc-soft ${wDelta >= 0 ? "bg-[#e6f1ff] text-[#2f6fb8]" : "bg-[#fdecef] text-[#b4374d]"}`} dir="ltr">{sign(wDelta, "%")}</span> <span className="text-[11.5px] text-[var(--muted)]">عن الأسبوع السابق</span></div>}
    </Link>;
    return <div className="cc-aurora calm relative isolate flex flex-col gap-4 pb-24 lg:gap-5 lg:pb-6">
      <style>{CALM}{`.cc-bell .es-iconbtn{width:46px;height:46px;border-radius:9999px;background:var(--surface);box-shadow:0 14px 34px -22px rgba(44,70,110,.28)}`}</style>{repCard}{visitsPop}
      <Helix className="absolute -top-6 left-0 -z-10 hidden w-[420px] opacity-55 sm:block lg:opacity-65" />
      <Helix className="absolute -top-10 left-0 -z-10 w-[260px] opacity-25 sm:hidden" />
      <header className="hidden grid-cols-[1fr_auto_1fr] items-center gap-4 pt-2 lg:grid">
        {profile}{title}
        <div className="flex items-center justify-end gap-2">{search(true)}<span className="cc-bell"><NotificationsBell role="admin" /></span><Link href="/account" aria-label="الإعدادات" className="cc-round es-cc-card"><Icon name="settings" size={19} /></Link></div>
      </header>
      <header className="flex flex-col gap-3 lg:hidden">{title}<div className="flex items-center justify-between gap-2"><div className="min-w-0">{profile}</div>{search(false)}</div></header>
      <section className="mt-1">
        <div className="text-[14px] text-[var(--muted)]">مرحبًا، {d.name}</div>
        <div className="mt-1 text-[28px] font-light leading-tight text-[var(--ink)] sm:text-[36px]">أهلًا بعودتك</div>
        <nav aria-label="أقسام الصفحة" className="es-tabs mt-4 gap-2 pb-2">{pills.map(([href, l, ic]) => <a key={href} href={href} onClick={() => setCcSec(href)} aria-current={ccSec === href ? "true" : undefined} className="cc-pill es-cc-card"><span className="cc-chip"><Icon name={ic} size={18} /></span>{l}<span aria-hidden className="cc-chev">‹</span></a>)}</nav>
      </section>
      <div className="grid gap-4 sm:grid-cols-2 lg:gap-5 xl:grid-cols-4">
        <CCard id="dash-today" title="زيارات اليوم" delay={0} onOpen={() => setPop("visits")} big={<Num v={p.today.visits} />} unit={p.today.active ? `${p.today.active} في الميدان الآن` : "زيارة"}
          rows={[["منجزة", p.today.done], ["مخطط", p.today.planned || "—"], ["متبقية", p.today.planned ? Math.max(0, p.today.planned - p.today.done) : "—"]]} />
        {!mgr ? <CCard title="مبيعات الشهر" delay={60} href="/sales?tab=sales" small={salesN !== null && salesN >= 100000} big={salesN !== null ? <Num v={salesN} fmt /> : "—"} unit={f?.configured ? "ر.س حتى اليوم" : f ? "دفترة غير مربوطة" : "جارٍ التحميل…"}
          rows={f?.configured ? [["المستهدف", f.plan?.target_revenue ? short(f.plan.target_revenue) : "—"], ["المحقق", planPct !== null ? `${planPct}%` : "—"], ["الشهر السابق", short(f.prev.sales)]] : []} />
          : <CCard title="بانتظار قرارك" delay={60} href="#inbox" big={<Num v={d.pendingTotal} />} unit="طلب" rows={d.inbox.slice(0, 3).map(x => [x.label, x.count] as [string, React.ReactNode])} />}
        <CCard title="تغطية الأطباء" delay={120} href="/doctors?tab=insights" big={<><Num v={covT ? Math.round(covV / covT * 100) : 0} /><span className="es-unit">%</span></>} unit="هذا الشهر" rows={[["فئة A", cov("A")], ["فئة B", cov("B")], ["فئة C", cov("C")]]} />
        <CCard title="التنبيهات" delay={180} href="/visits?tab=insights" big={<Num v={p.today.red + redIns + gapsN} />} unit="تحتاج إلى متابعة" rows={[["زيارات عليها علامة", p.today.red], ["ملاحظات مهمة", redIns], ["بيانات ناقصة", gapsN]]} />
      </div>
      <div className="grid gap-4 lg:gap-5 xl:grid-cols-3">
        {weekCard}
        <CCard title="جودة الزيارات" delay={300} href="/visits?tab=insights" big={<Num v={p.quality.week} />} unit={`من 100 · ${p.quality.lastWeek ? `${sign(qDelta)} عن الأسبوع السابق` : "آخر 7 أيام"}`}
          rows={[["ممتازة", p.quality.bands.excellent], ["جيدة", p.quality.bands.good], ["ضعيفة", p.quality.bands.weak]]} />
        <HealthHero h={hIn} center />
      </div>
      <div className="grid gap-4 lg:gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">{visits}{team}</div>
      <StartHere input={aIn} today={d.today} onDone={() => void load()} />
      {!mgr && daftra}
      <AdminSmartBoard />
      {decisions}
      {activity}
      <QuickFab mgr={mgr} />
    </div>;
  }

  return <div className="calm flex flex-col gap-4 pb-24 lg:gap-5 lg:pb-6">
    <style>{CALM}</style>{repCard}{visitsPop}
    {header}
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:gap-5 xl:grid-cols-4">{hero}{tiles}</div>
    <div className="grid gap-4 lg:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"><HealthHero h={hIn} />{visits}</div>
    <StartHere input={aIn} today={d.today} onDone={() => void load()} />
    <div className={`grid gap-4 lg:gap-5 ${mgr ? "" : "xl:grid-cols-[1.25fr_1fr]"}`}>{!mgr && daftra}{team}</div>
    <AdminSmartBoard />
    {decisions}
    {activity}
    <QuickFab mgr={mgr} />
  </div>;
}
