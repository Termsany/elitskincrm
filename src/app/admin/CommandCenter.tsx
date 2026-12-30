"use client";
import { keepLast, readLast } from "@/lib/last-seen";
import { L } from "@/lib/fmt";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { api } from "@/lib/api";
import { monthWork, teamLine } from "@/lib/home-core";
import type { HomeCardsData } from "@/lib/home-cards";
import { UndoProvider } from "@/components/UndoToast";
import { DASH_STYLE, NeedsLine, QuickFab } from "./DashParts";
import { HomeCards } from "./HomeCards";
import { PlansSheet, type ProductSales, type TeamSales } from "./HomeTop";
import { CALM, type D } from "./dash-data";

const card = "rounded-[24px] bg-[var(--surface)]";

export default function CommandCenter() { return <UndoProvider><Dash /></UndoProvider>; }

/**
 * The admin home: a new task, one line for what waits for a decision, then six cards that each open their details, and the
 * way to «المتابعة». The sales manager gets the same page: every block reads data his scope allows (lib/manager-scope), the
 * owner-only decision groups are filtered server-side, and his samples card has no custody figures.
 */
function Dash() {
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(false);
  const [team, setTeam] = useState<TeamSales | null>(null); const [prods, setProds] = useState<ProductSales | null>(null); const [salesErr, setSalesErr] = useState(false);
  const [daily, setDaily] = useState<number[] | null>(null); const [nx, setNx] = useState<number | null>(null);
  const [cards, setCards] = useState<HomeCardsData | null>(null); const [cardsErr, setCardsErr] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const back = useRef<HTMLElement | null>(null);
  const load = useCallback(async () => {
    // the slower blocks fill in when they arrive; the page waits for its first answer only
    void api<HomeCardsData>("/api/admin/home-cards").then(c => { if (c.ok) { setCards(c.data); keepLast("home-cards", c.data); } setCardsErr(!c.ok); });
    // sales do not wait for the dashboard: both are asked at once (the server takes this month when none is named)
    void Promise.all([api<TeamSales>("/api/sales?view=team"), api<ProductSales>("/api/sales?view=products")]).then(([t, pr]) => {
      if (t.ok) { setTeam(t.data); keepLast("home-team", t.data); } if (pr.ok) { setProds(pr.data); keepLast("home-prods", pr.data); } setSalesErr(!t.ok); });
    void api<{ nextWeek?: { withPlan?: number } }>("/api/smart").then(s => setNx(s.ok && typeof s.data.nextWeek?.withPlan === "number" ? s.data.nextWeek.withPlan : null));
    void api<{ daily: number[] }>("/api/admin/home-pace").then(p => setDaily(p.ok ? p.data.daily : null)); // no chart without it: the sheet falls back to the bar
    const a = await api<D>("/api/admin/dashboard");
    if (a.ok) { setD(a.data); keepLast("home", a.data); } setErr(!a.ok);
  }, []);
  // back on the home: the last numbers of this tab show at once, and the fresh ones replace them as they arrive
  useEffect(() => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date()), last = readLast<D>("home");
    if (last?.today !== today) return; // yesterday's numbers are not shown as today's
    setD(x => x ?? last); setTeam(x => x ?? readLast<TeamSales>("home-team")); setProds(x => x ?? readLast<ProductSales>("home-prods")); setCards(x => x ?? readLast<HomeCardsData>("home-cards"));
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 120000); return () => clearInterval(t); }, [load]);
  const closePlans = useCallback(() => { setPlansOpen(false); back.current?.focus(); }, []);
  if (err && !d) return <div className={`${card} mt-4 p-8 text-center`}><Icon name="warn" size={28} className="mx-auto text-[var(--warn)]" /><div className="mt-2 font-semibold">تعذر تحميل الرئيسية</div><button type="button" onClick={() => void load()} className="es-btn-accent mt-3">إعادة المحاولة</button></div>;
  if (!d) return <div className="mt-4 space-y-4" aria-busy="true"><div className="h-40 animate-pulse rounded-[24px] bg-[var(--surface)]" /><div className="h-32 animate-pulse rounded-[24px] bg-[var(--surface)]" /><div className="h-72 animate-pulse rounded-[24px] bg-[var(--surface)]" /></div>;

  const mgr = !!d.manager, month = d.today.slice(0, 7), work = monthWork(month, d.today), line = team ? teamLine(team.total, team.reps) : null;
  const plans = d.inbox.find(x => x.key === "plans");
  const dateLabel = new Date(`${d.today}T12:00:00`).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "long" });
  return <div className="calm flex flex-col gap-4 pb-24 lg:pb-6">
    <style>{CALM}{DASH_STYLE}</style>
    <section className="flex items-center justify-between gap-3">
      <div className="min-w-0"><h1 className="text-[22px] font-semibold leading-tight text-[var(--ink)] sm:text-[26px]">{d.greeting}، {d.name}</h1><div className="mt-1 text-[14px] text-[var(--ink-soft)] sm:text-[15px]">{dateLabel}</div></div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={() => window.dispatchEvent(new Event("open-command-palette"))} aria-label="بحث سريع" className="es-iconbtn !h-11 !w-11 md:hidden"><Icon name="search" size={19} /></button>
        <Link href="/tasks?view=full" className="es-btn-accent whitespace-nowrap"><Icon name="new-visit" size={19} />مهمة جديدة</Link>
      </div>
    </section>
    {err && <p role="status" className="text-[13px] text-[var(--warn)]">تعذر التحديث، والمعروض آخر ما حُمّل.</p>}
    <NeedsLine input={{ manager: mgr, reps: d.pulse.today.reps, withPlan: nx, pendingTotal: d.pendingTotal, insights: d.insights, morning: d.morning || null, inbox: d.inbox }} today={d.today} onDone={() => void load()}
      onPlans={() => { back.current = document.activeElement as HTMLElement | null; setPlansOpen(true); }} />
    <HomeCards month={month} today={d.today} line={line} daily={daily} team={team} products={prods} failed={salesErr} work={work} cards={cards} cardsFailed={cardsErr} reps={d.team} owner={!mgr} plansWaiting={plans?.count ?? 0} />
    <Link href="/admin/team" className={`${card} flex min-h-[56px] items-center justify-between gap-3 px-5 py-3.5 text-[15px] leading-6 text-[var(--ink-soft)] transition hover:bg-[var(--surface-2)]`}>
      <span className="min-w-0"><b className="font-semibold text-[var(--ink)]">متابعة الفريق</b> · الشركة من الهدف، وكل مندوب بخطته ومبيعاته، والأطباء الذين يحتاجون تحركًا</span><Icon name="chevron-left" size={20} className="shrink-0" />
    </Link>
    <Link href="/admin/followup" className={`${card} flex min-h-[56px] items-center justify-between gap-3 px-5 py-3.5 text-[15px] leading-6 text-[var(--ink-soft)] transition hover:bg-[var(--surface-2)]`}>
      <span className="min-w-0"><b className="font-semibold text-[var(--ink)]">مراجعة الأسبوع</b> · تجهيز الشهر وخطط الأسبوع القادم والتنبيهات وآخر النشاط</span><Icon name="chevron-left" size={20} className="shrink-0" />
    </Link>
    {plansOpen && <PlansSheet items={plans?.items || []} onClose={closePlans} onDone={() => void load()} />}
    <QuickFab mgr={mgr} />
  </div>;
}
