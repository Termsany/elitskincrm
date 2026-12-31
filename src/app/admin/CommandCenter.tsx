"use client";
import { keepLast, readLast } from "@/lib/last-seen";
import { L } from "@/lib/fmt";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { api } from "@/lib/api";
import { monthWork, teamLine } from "@/lib/home-core";
import type { HomeCardsData } from "@/lib/home-cards";
import { UndoProvider } from "@/components/UndoToast";
import { homeNeeds } from "@/lib/dash-health";
import { DASH_STYLE, QuickFab } from "./DashParts";
import { HomeBoard } from "./HomeBoard";
import { HomeCards, type Card } from "./HomeCards";
import OrdersHome from "../orders/OrdersHome";
import { boardRows, type Board, type Kinds } from "./team/TeamBoard";
import { PlansSheet, type ProductSales, type TeamSales } from "./HomeTop";
import { CALM, type D } from "./dash-data";

const card = "es-glass rounded-[22px]";

export default function CommandCenter() { return <UndoProvider><Dash /></UndoProvider>; }

/**
 * The admin home, with «متابعة الفريق» in it: the month in one sentence, the next step, the company and the reps on one board,
 * the doctors that need a move (./HomeBoard), then the six details and the way to «مراجعة الأسبوع». The sales manager gets the
 * same page: every block reads data his scope allows (lib/manager-scope), the owner-only decision groups are filtered
 * server-side, and his samples card has no custody figures.
 */
function Dash() {
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(false);
  const [team, setTeam] = useState<TeamSales | null>(null); const [prods, setProds] = useState<ProductSales | null>(null); const [salesErr, setSalesErr] = useState(false);
  const [daily, setDaily] = useState<number[] | null>(null); const [nx, setNx] = useState<number | null>(null);
  const [cards, setCards] = useState<HomeCardsData | null>(null); const [cardsErr, setCardsErr] = useState(false);
  const [board, setBoard] = useState<Board | null>(null); const [boardErr, setBoardErr] = useState(false); const [kinds, setKinds] = useState<Kinds | null>(null); const [kindsErr, setKindsErr] = useState(false);
  const [unnamed, setUnnamed] = useState(0);
  const [plansOpen, setPlansOpen] = useState(false); const [detail, setDetail] = useState<Card | null>(null); const [run, setRun] = useState(0);
  const back = useRef<HTMLElement | null>(null);
  const load = useCallback(async () => {
    // the slower blocks fill in when they arrive; the page waits for its first answer only
    void api<HomeCardsData>("/api/admin/home-cards").then(c => { if (c.ok) { setCards(c.data); keepLast("home-cards", c.data); } setCardsErr(!c.ok); });
    void api<Board>("/api/admin/team-board").then(b => { if (b.ok) { setBoard(b.data); keepLast("home-board", b.data); } setBoardErr(!b.ok); });
    void api<{ kinds: Kinds }>("/api/admin/team-board?part=doctors&all=1").then(k => { if (k.ok) setKinds(k.data.kinds); setKindsErr(!k.ok); });
    void api<{ unknown: number }>("/api/admin/sales/distributor").then(x => { if (x.ok) setUnnamed(x.data.unknown); });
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
    setD(x => x ?? last); setTeam(x => x ?? readLast<TeamSales>("home-team")); setProds(x => x ?? readLast<ProductSales>("home-prods")); setCards(x => x ?? readLast<HomeCardsData>("home-cards")); setBoard(x => x ?? readLast<Board>("home-board"));
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 120000); return () => clearInterval(t); }, [load]);
  const rows = useMemo(() => board ? boardRows(board, team) : [], [board, team]);
  const projected = useMemo(() => Object.fromEntries((team?.reps ?? []).map(r => [r.rep_id, r.projected?.amount ?? null])), [team]);
  const closePlans = useCallback(() => { setPlansOpen(false); back.current?.focus(); }, []);
  const openDetail = useCallback((c: Card | null) => { if (c) back.current = document.activeElement as HTMLElement | null; setDetail(c); if (!c) back.current?.focus(); }, []);
  if (err && !d) return <div className={`es-calmglass ${card} mt-4 p-8 text-center`}><Icon name="warn" size={28} className="mx-auto text-[var(--warn)]" /><div className="mt-2 font-semibold">تعذر تحميل الرئيسية</div><button type="button" onClick={() => void load()} className="es-btn-accent mt-3">إعادة المحاولة</button></div>;
  if (!d) return <div className="es-calmglass mt-4 space-y-4" aria-busy="true"><div className={`h-40 animate-pulse ${card}`} /><div className={`h-32 animate-pulse ${card}`} /><div className={`h-72 animate-pulse ${card}`} /></div>;

  const mgr = !!d.manager, month = d.today.slice(0, 7), work = monthWork(month, d.today), line = team ? teamLine(team.total, team.reps) : null;
  const company = line && team ? { sold: line.sold, target: line.target, due: team.total.due.amount ?? 0, projected: line.projected } : null;
  // sales the company counts and no line of the board shows: the house account and reps who left
  const house = team ? Math.max(0, Math.round((team.total.sales.amount ?? 0) - rows.reduce((s, r) => s + (r.sold ?? 0), 0))) : 0;
  const classA = d.pulse.coverage.find(c => c.cls === "A") ?? null;
  const plans = d.inbox.find(x => x.key === "plans");
  const dateLabel = new Date(`${d.today}T12:00:00`).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "long" });
  return <div className="calm es-calmglass flex flex-col gap-4 pb-24 lg:pb-6">
    <style>{CALM}{DASH_STYLE}</style>
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 text-[14px] leading-6 text-[var(--ink-soft)] sm:text-[15px]">{dateLabel}، يوم العمل {work.passed} من {work.total}</p>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={() => window.dispatchEvent(new Event("open-command-palette"))} aria-label="بحث سريع" className="es-iconbtn !h-11 !w-11 md:hidden"><Icon name="search" size={19} /></button>
        <Link href="/tasks?view=full" className="es-btn-soft es-glass-in whitespace-nowrap md:!hidden"><Icon name="new-visit" size={19} />مهمة جديدة</Link>
      </div>
    </div>
    {err && <p role="status" className="text-[13px] text-[var(--warn)]">تعذر التحديث، والمعروض آخر ما حُمّل.</p>}
    <OrdersHome glass />
    {board ? <HomeBoard board={board} rows={rows} projected={projected} company={company} house={house} salesFailed={salesErr} left={work.left} kinds={kinds} kindsFailed={kindsErr}
      coverage={cards?.doctors ? { visited: cards.doctors.visited, total: cards.doctors.total, a: classA } : null}
      needs={homeNeeds({ manager: mgr, reps: d.pulse.today.reps, withPlan: nx, pendingTotal: d.pendingTotal, insights: d.insights, morning: d.morning || null, inbox: d.inbox })} unnamed={unnamed}
      onPlans={() => { back.current = document.activeElement as HTMLElement | null; setPlansOpen(true); }} onSales={() => openDetail("sales")} run={run} onReplay={() => setRun(n => n + 1)} onReload={() => void load()} />
      : boardErr ? <div className={`${card} p-8 text-center`}><div className="font-semibold">تعذر تحميل الفريق</div><button type="button" onClick={() => void load()} className="es-btn-accent mt-3">إعادة المحاولة</button></div>
      : <div className={`h-96 animate-pulse ${card}`} aria-busy="true" />}
    <h2 className="mt-1 text-[18px] font-semibold text-[var(--ink)]">تفاصيل الشهر</h2>
    <HomeCards month={month} today={d.today} line={line} daily={daily} team={team} products={prods} failed={salesErr} work={work} cards={cards} cardsFailed={cardsErr} reps={d.team} owner={!mgr} plansWaiting={plans?.count ?? 0} open={detail} onOpen={openDetail} run={run} />
    <Link href="/admin/followup" className={`${card} es-glass-press flex min-h-[56px] items-center justify-between gap-3 px-5 py-3.5 text-[15px] leading-6 text-[var(--ink-soft)]`}>
      <span className="min-w-0"><b className="font-semibold text-[var(--ink)]">مراجعة الأسبوع</b> · تجهيز الشهر وخطط الأسبوع القادم والتنبيهات وآخر النشاط</span><Icon name="chevron-left" size={20} className="shrink-0" />
    </Link>
    {plansOpen && <PlansSheet items={plans?.items || []} onClose={closePlans} onDone={() => void load()} />}
    <QuickFab mgr={mgr} />
  </div>;
}
