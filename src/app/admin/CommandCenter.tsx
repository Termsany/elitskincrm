"use client";
import { L } from "@/lib/fmt";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { api } from "@/lib/api";
import { monthWork, teamLine } from "@/lib/home-core";
import { useToast } from "@/components/Toast";
import { UndoProvider } from "@/components/UndoToast";
import { DASH_STYLE, NeedsStrip, QuickFab, remindPlans } from "./DashParts";
import { HomeCards, PaceChart } from "./HomeCards";
import { PlansSheet, RepsTable, type ProductSales, type TeamSales } from "./HomeTop";
import { CALM, type D } from "./dash-data";

const card = "rounded-[24px] bg-[var(--surface)]";

export default function CommandCenter() { return <UndoProvider><Dash /></UndoProvider>; }

/**
 * The admin home, in the order of the morning: what needs a decision now, the four figures, sales against target beside
 * the reps, then next week's plans and the way to «المتابعة». The sales manager gets the same page: every block reads
 * data his scope allows (lib/manager-scope), and the owner-only decision groups are filtered server-side.
 */
function Dash() {
  const toast = useToast();
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(false);
  const [team, setTeam] = useState<TeamSales | null>(null); const [prods, setProds] = useState<ProductSales | null>(null); const [salesErr, setSalesErr] = useState(false);
  const [daily, setDaily] = useState<number[] | null>(null); const [nx, setNx] = useState<number | null>(null);
  const [prep, setPrep] = useState<{ month: string; season: boolean; reps: number; ready: number } | null>(null);
  const [plansOpen, setPlansOpen] = useState(false); const [shown, setShown] = useState(""); const [busy, setBusy] = useState(false);
  const back = useRef<HTMLElement | null>(null);
  const load = useCallback(async () => {
    const [a, s, p, m] = await Promise.all([api<D>("/api/admin/dashboard"), api<{ nextWeek?: { withPlan?: number } }>("/api/smart"), api<{ daily: number[] }>("/api/admin/home-pace"), api<{ month: string; season: boolean; reps: number; ready: number }>("/api/plans/month?brief=1")]);
    setPrep(m.ok && m.data.season && m.data.reps > 0 ? m.data : null);
    if (a.ok) setD(a.data); setErr(!a.ok);
    setNx(s.ok && typeof s.data.nextWeek?.withPlan === "number" ? s.data.nextWeek.withPlan : null);
    setDaily(p.ok ? p.data.daily : null); // no chart without it: the card falls back to the bar
    if (!a.ok) return;
    const month = a.data.today.slice(0, 7);
    const [t, pr] = await Promise.all([api<TeamSales>(`/api/sales?view=team&month=${month}`), api<ProductSales>(`/api/sales?view=products&month=${month}`)]);
    if (t.ok) setTeam(t.data); if (pr.ok) setProds(pr.data); setSalesErr(!t.ok);
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 120000); return () => clearInterval(t); }, [load]);
  const closePlans = useCallback(() => { setPlansOpen(false); back.current?.focus(); }, []);
  if (err && !d) return <div className={`${card} mt-4 p-8 text-center`}><Icon name="warn" size={28} className="mx-auto text-[var(--warn)]" /><div className="mt-2 font-semibold">تعذر تحميل الرئيسية</div><button type="button" onClick={() => void load()} className="es-btn-accent mt-3">إعادة المحاولة</button></div>;
  if (!d) return <div className="mt-4 space-y-4" aria-busy="true"><div className="h-40 animate-pulse rounded-[24px] bg-[var(--surface)]" /><div className="h-32 animate-pulse rounded-[24px] bg-[var(--surface)]" /><div className="h-72 animate-pulse rounded-[24px] bg-[var(--surface)]" /></div>;

  const mgr = !!d.manager, month = d.today.slice(0, 7), work = monthWork(month, d.today), line = team ? teamLine(team.total, team.reps) : null;
  const reps = d.pulse.today.reps, sent = nx === null ? null : Math.min(nx, reps), gaps = d.gaps?.length ?? 0;
  const dateLabel = new Date(`${d.today}T12:00:00`).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "long" });
  return <div className="calm flex flex-col gap-4 pb-24 lg:pb-6">
    <style>{CALM}{DASH_STYLE}</style>
    <section className="flex items-end justify-between gap-4">
      <div className="min-w-0"><h1 className="text-[24px] font-semibold leading-tight text-[var(--ink)] sm:text-[26px]">{d.greeting}، {d.name}</h1><div className="mt-1 text-[14px] text-[var(--ink-soft)]">{dateLabel} · يوم العمل {work.passed} من {work.total}</div></div>
      <button type="button" onClick={() => window.dispatchEvent(new Event("open-command-palette"))} aria-label="بحث سريع" className="es-iconbtn !h-11 !w-11 shrink-0 md:hidden"><Icon name="search" size={19} /></button>
    </section>
    {err && <p role="status" className="text-[13px] text-[var(--warn)]">تعذر التحديث، والمعروض آخر ما حُمّل.</p>}
    <NeedsStrip input={{ manager: mgr, reps, withPlan: nx, pendingTotal: d.pendingTotal, insights: d.insights, morning: d.morning || null, inbox: d.inbox }} today={d.today} onShown={setShown} onDone={() => void load()}
      onPlans={() => { back.current = document.activeElement as HTMLElement | null; setPlansOpen(true); }} />
    <HomeCards month={month} line={line} team={team} products={prods} failed={salesErr} work={work} coverage={d.pulse.coverage} reps={d.team} owner={!mgr} />
    <div className="grid gap-4 xl:grid-cols-2"><PaceChart line={line} daily={daily} today={d.today} failed={salesErr} /><RepsTable sales={team} today={d.team} /></div>
    <div className={`grid gap-4 md:grid-cols-2 ${prep ? "xl:grid-cols-3" : ""}`}>
      <section className={`${card} flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5`} aria-labelledby="next-h">
        <div className="min-w-0"><h2 id="next-h" className="text-[17px] font-semibold text-[var(--ink)]">خطط الأسبوع القادم</h2><p className="mt-0.5 text-[14px] text-[var(--ink-soft)]">{sent === null ? "تعذر تحميل حالة الخطط" : !reps ? "لا مناديب نشطين" : sent >= reps ? "أرسل جميع المناديب خططهم" : `أُرسلت ${sent} من ${reps} خطط للأسبوع القادم`}</p></div>
        {/* the strip above has the same button: one place at a time */}
        {sent !== null && sent < reps && !shown.split(",").includes("plans") && <button type="button" disabled={busy} onClick={() => { setBusy(true); void remindPlans(toast).then(() => { setBusy(false); void load(); }); }} className="es-btn-soft disabled:opacity-60">{busy ? "جارٍ الإرسال…" : "ذكّر من لم يرسل"}</button>}
      </section>
      {prep && <Link href="/plans?tab=month" className={`${card} flex min-h-[76px] items-center justify-between gap-3 p-4 transition hover:bg-[var(--surface-2)] sm:p-5`}>
        <span className="min-w-0"><b className="block text-[17px] font-semibold text-[var(--ink)]">تجهيز {new Date(`${prep.month}-15T12:00:00`).toLocaleDateString(L, { month: "long" })}</b><span className="mt-0.5 block text-[14px] text-[var(--ink-soft)]">{prep.ready} من {prep.reps} جاهزون بالتوقع وخطة الأسبوع الأول</span></span>
        <Icon name="chevron-left" size={18} className="shrink-0 text-[var(--muted)]" />
      </Link>}
      <Link href="/admin/followup" className={`${card} ${prep ? "md:col-span-2 xl:col-span-1" : ""} flex min-h-[76px] items-center justify-between gap-3 p-4 transition hover:bg-[var(--surface-2)] sm:p-5`}>
        <span className="min-w-0"><b className="block text-[17px] font-semibold text-[var(--ink)]">كل المتابعات</b><span className="mt-0.5 block text-[14px] text-[var(--ink-soft)]">{gaps ? `بيانات ناقصة: ${gaps} · ` : ""}نبض الأسبوع والتنبيهات والنشاط</span></span><Icon name="chevron-left" size={20} className="shrink-0 text-[var(--ink-soft)]" />
      </Link>
    </div>
    {plansOpen && <PlansSheet items={d.inbox.find(x => x.key === "plans")?.items || []} onClose={closePlans} onDone={() => void load()} />}
    <QuickFab mgr={mgr} />
  </div>;
}
