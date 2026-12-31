"use client";
import { useCallback } from "react";
import { num } from "@/lib/fmt";
import { paceStatus } from "@/lib/pace-rules";
import { monthNeed, teamLine } from "@/lib/home-core";
import type { HomeCardsData } from "@/lib/home-cards";
import { Icon } from "@/components/Icon";
import { Roll } from "@/components/Roll";
import Sheet, { btnSoft } from "@/components/Sheet";
import { DoctorsDetails, PlanDetails, SamplesDetails, TasksDetails, TodayDetails } from "./HomeDetails";
import { PaceChart } from "./PaceChart";
import { SalesDetail, startedOf, STATE_AR, type ProductSales, type RepToday, type TeamSales } from "./HomeTop";

type Line = ReturnType<typeof teamLine>;
export type Card = "today" | "doctors" | "sales" | "plan" | "samples" | "tasks";
type Mini = { label: string; value: string; warn?: boolean };
type View = { key: Card; title: string; icon: string; look: keyof typeof LOOK; value: string; sub: string; pct: number | null; due?: number | null; bar?: string; mini: Mini[] };

const LOOK = {
  teal: { tile: "bg-[var(--chip-ok)] text-[var(--chip-ok-ink)]", bar: "color-mix(in oklab, var(--accent-strong) 82%, var(--page))" },
  navy: { tile: "bg-[color-mix(in_oklab,#7f9db6_34%,transparent)] text-[var(--ink)]", bar: "#6f8fa8" },
  gold: { tile: "bg-[var(--chip-follow)] text-[var(--chip-follow-ink)]", bar: "var(--gold)" },
};

/** The plan bar tells how the month is going, by the same lines as a rep's state: 80% and over on track, 50% and over needs follow-up, under that at risk. */
const planBar = (pct: number | null) => pct === null ? undefined : pct >= 80 ? LOOK.teal.bar : pct >= 50 ? "var(--gold)" : "var(--danger)";

/** One card: the whole of it is the button that opens its details. Its first warning takes the place of the plain line. */
function CardButton({ v, onOpen }: { v: View; onOpen: () => void }) {
  const alert = v.mini.find(m => m.warn);
  return <button type="button" aria-haspopup="dialog" onClick={onOpen} className="es-glass es-glass-press grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 rounded-[18px] p-3.5 text-start">
    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-[13px] ${LOOK[v.look].tile}`}><Icon name={v.icon} size={20} /></span>
    <span className="min-w-0"><span className="flex items-baseline justify-between gap-2"><b className="truncate text-[15.5px] font-semibold text-[var(--ink)]">{v.title}</b><strong className="shrink-0 text-[17px] font-semibold tabular-nums text-[var(--ink)]" dir="ltr"><Roll text={v.value} /></strong></span>
      <span className={`block truncate text-[13.5px] leading-5 ${alert ? "font-medium text-[var(--warn)]" : "text-[var(--ink-soft)]"}`}>{alert ? `${alert.label}: ${alert.value}` : v.sub}</span></span>
    <Icon name="chevron-left" size={18} className="shrink-0 text-[var(--ink-soft)]" />
    {v.pct !== null && <span aria-hidden="true" className="relative col-span-3 h-1.5 overflow-hidden rounded-full bg-[var(--groove)]"><span className="hl-bar absolute inset-y-0 start-0 rounded-full transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${Math.max(0, Math.min(100, v.pct))}%`, background: v.bar ?? LOOK[v.look].bar }} />
      {v.due != null && <span className="absolute inset-y-0 w-0.5 bg-[var(--ink)] opacity-60" style={{ insetInlineStart: `calc(${Math.min(100, v.due)}% - 2px)` }} />}</span>}
  </button>;
}

const NA = "—";
/** 105 أطباء، 120 طبيبًا، 100 طبيب: the counted noun after any number. */
const doctorsWord = (n: number) => { const r = n % 100; return r >= 3 && r <= 10 ? "أطباء" : r > 10 ? "طبيبًا" : "طبيب"; };
const percent = (n: number | null) => n === null ? NA : `${n}%`;

/** «اليوم»: with one or two reps each has his figure; with more, how many started and how many have not. */
function todayView(reps: RepToday[]): View {
  const visits = reps.reduce((s, r) => s + r.visits, 0), planned = reps.reduce((s, r) => s + r.planned, 0), done = reps.reduce((s, r) => s + r.done, 0);
  const idle = reps.filter(r => r.state === "idle").length, { started } = startedOf(reps), off = reps.filter(r => r.state === "off").length;
  const each = reps.map((r): Mini => ({ label: r.rep_name, value: r.planned ? `${r.done} من ${r.planned}` : r.state === "off" ? "إجازة" : num(r.visits) }));
  const waiting: Mini = { label: "لم يبدأ بعد", value: num(idle), warn: idle > 0 };
  return { key: "today", title: "اليوم", icon: "map", look: "teal", value: num(visits), pct: planned ? done / planned * 100 : null,
    sub: planned ? `زيارات اليوم، نُفّذ ${done} من ${planned} في الخطة` : "زيارات اليوم، ولا خطة لليوم",
    mini: reps.length && reps.length <= 2 ? [...each, waiting, ...(reps.length === 1 ? [{ label: "في إجازة", value: num(off) }] : [])] : [{ label: "بدؤوا العمل", value: num(started) }, waiting, { label: "في إجازة", value: num(off) }] };
}

/** What is left of the month: the days, and what each of them has to bring. */
function MonthNeed({ line, work }: { line: Line; work: { left: number; total: number } }) {
  const need = monthNeed(line, work.left);
  const cell = (label: string, value: string) => <div className="min-w-0 rounded-2xl bg-[var(--surface-2)] p-3"><div className="text-[13px] text-[var(--ink-soft)]">{label}</div><div className="mt-0.5 text-[17px] font-semibold tabular-nums text-[var(--ink)]">{value}</div></div>;
  return <div className="grid grid-cols-2 gap-2.5">{cell("المطلوب كل يوم عمل", need.perDay === null ? NA : `${num(need.perDay)} ر.س`)}{cell("أيام العمل المتبقية", `${work.left} من ${work.total}`)}</div>;
}

/** The six details of the home, one quiet row each. Opening one loads its lists; closing gives the focus back to it. */
export function HomeCards({ month, today, line, daily, team, products, failed, work, cards, cardsFailed, reps, owner, plansWaiting, open, onOpen, run }: {
  month: string; today: string; line: Line | null; daily: number[] | null; team: TeamSales | null; products: ProductSales | null; failed: boolean; work: { left: number; total: number };
  cards: HomeCardsData | null; cardsFailed: boolean; reps: RepToday[]; owner: boolean; plansWaiting: number; open: Card | null; onOpen: (c: Card | null) => void; run: number;
}) {
  // the company card of the board opens «المبيعات» too, so the page holds which one is open and gives the focus back
  const close = useCallback(() => onOpen(null), [onOpen]);
  const goal = !!line && line.target > 0, salesWait = failed ? "تعذر التحميل" : "جارٍ التحميل…";
  // a card whose figure failed says so and still opens
  const blank = (key: Card, title: string, icon: string, look: View["look"], labels: string[]): View => ({ key, title, icon, look, value: NA, sub: cards || cardsFailed ? "تعذر التحميل" : "جارٍ التحميل…", pct: null, mini: labels.map(label => ({ label, value: NA })) });
  const { doctors: d, plan: p, samples: s, tasks: t } = cards ?? { doctors: null, plan: null, samples: null, tasks: null };
  const views: View[] = [
    todayView(reps),
    d ? { key: "doctors", title: "الأطباء", icon: "doctors", look: "navy", value: num(d.visited), sub: `زيروا هذا الشهر من ${num(d.total)} ${doctorsWord(d.total)}`, pct: d.total ? d.visited / d.total * 100 : null,
      mini: [{ label: "لم تتم زيارتهم", value: num(d.missed) }, { label: "فئة A\u200F متأخرون", value: num(d.lateA), warn: d.lateA > 0 }, { label: "زيارات بلا بيع", value: num(d.noSale), warn: d.noSale > 0 }] }
      : blank("doctors", "الأطباء", "doctors", "navy", ["لم تتم زيارتهم", "فئة A\u200F متأخرون", "زيارات بلا بيع"]),
    { key: "sales", title: "المبيعات", icon: "sales", look: "gold", value: !line ? NA : goal ? percent(line.pct) : num(line.sold), sub: !line ? salesWait : goal ? `${num(line.sold)} من ${num(line.target)} ر.س` : "ر.س، ولا هدف لهذا الشهر", pct: line?.pct ?? null, due: goal ? line!.due : null,
      mini: [{ label: "المتبقي للهدف", value: goal ? num(monthNeed(line!, work.left).remaining) : NA }, { label: "المتوقع", value: line?.projected != null ? num(line.projected) : NA },
        { label: "الحالة", value: line ? STATE_AR[paceStatus(line.pace)] : NA, warn: !!line && ["warn", "bad"].includes(paceStatus(line.pace)) }] },
    p ? { key: "plan", title: "الالتزام بالخطة", icon: "plans", look: "teal", value: percent(p.pct), sub: p.planned ? `نُفّذ ${num(p.done)} من ${num(p.planned)} في الخطة` : "لا خطة لهذا الشهر حتى اليوم", pct: p.pct, bar: planBar(p.pct),
      mini: [{ label: "فاتت", value: num(p.missed), warn: p.missed > 0 }, { label: "خارج الخطة", value: num(p.outside) }, { label: "بانتظار اعتمادك", value: num(plansWaiting) }] }
      : blank("plan", "الالتزام بالخطة", "plans", "teal", ["فاتت", "خارج الخطة", "بانتظار اعتمادك"]),
    s ? { key: "samples", title: "العينات", icon: "products", look: "gold", value: num(s.custody ? s.custody.used : s.units), pct: s.custody ? s.custody.received ? s.custody.used / s.custody.received * 100 : null : s.rate,
      sub: s.custody ? `وُزّعت من ${num(s.custody.received)} وحدة مستلمة` : `وحدة وُزّعت خلال ${s.days} يومًا`,
      mini: [s.custody ? { label: "مع المناديب", value: num(s.custody.left), warn: s.custody.left < 0 } : { label: "حُوّلت إلى طلب", value: num(s.converted) }, { label: "أطباء استلموا", value: num(s.doctors) }, { label: "نسبة التحول", value: percent(s.rate) }] }
      : blank("samples", "العينات", "products", "gold", ["الموزّع", "أطباء استلموا", "نسبة التحول"]),
    t ? { key: "tasks", title: "المهام", icon: "tasks", look: "navy", value: percent(t.progress), sub: t.open === 0 ? "لا مهام مفتوحة" : t.open === 1 ? "إنجاز المهمة المفتوحة" : t.open === 2 ? "متوسط إنجاز مهمتين مفتوحتين" : `متوسط إنجاز ${t.open} ${t.open <= 10 ? "مهام مفتوحة" : "مهمة مفتوحة"}`, pct: t.progress,
      mini: [{ label: "قيد التنفيذ", value: num(t.running) }, { label: "متأخرة", value: num(t.late), warn: t.late > 0 }, { label: "اكتملت", value: num(t.done) }] }
      : blank("tasks", "المهام", "tasks", "navy", ["قيد التنفيذ", "متأخرة", "اكتملت"]),
  ];
  return <>
    <div key={run} className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">{views.map(v => <CardButton key={v.key} v={v} onOpen={() => onOpen(v.key)} />)}</div>
    {open && <Sheet title={views.find(v => v.key === open)!.title} wide onClose={close} footer={<button type="button" className={`${btnSoft} flex-1`} onClick={close}>إغلاق</button>}>
      {open === "today" && <TodayDetails team={reps} />}
      {open === "doctors" && <DoctorsDetails owner={owner} />}
      {open === "sales" && (team ? <div className="space-y-5"><PaceChart line={line} daily={daily} today={today} failed={failed} />{goal && <MonthNeed line={line!} work={work} />}<SalesDetail month={month} team={team} products={products} owner={owner} /></div> : <p className="py-6 text-center text-[14px]">{salesWait}</p>)}
      {open === "plan" && <PlanDetails waiting={plansWaiting} />}
      {open === "samples" && <SamplesDetails />}
      {open === "tasks" && <TasksDetails />}
    </Sheet>}
  </>;
}
