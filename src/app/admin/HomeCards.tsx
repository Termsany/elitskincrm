"use client";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { num, short } from "@/lib/fmt";
import { PACE_COLOR, paceStatus } from "@/lib/pace-rules";
import { monthNeed, paceSeries, teamLine } from "@/lib/home-core";
import Sheet, { btnSoft } from "@/components/Sheet";
import { PaceTag, RepsTodayDetail, SalesDetail, Track, type ProductSales, type RepToday, type TeamSales } from "./HomeTop";

export type Coverage = Array<{ cls: string; total: number; visited: number }>;
type Line = ReturnType<typeof teamLine>;
type Work = { total: number; passed: number; left: number };
type Card = "sales" | "projected" | "coverage" | "visits";

/** A plain bar for a share that has no pace (coverage, today's plan). */
const Neutral = ({ pct }: { pct: number }) => <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]"><div className="h-full rounded-full bg-[var(--ink-soft)]" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} /></div>;
const Cell = ({ label, value }: { label: string; value: string }) => <div className="rounded-2xl bg-[var(--surface-2)] p-3.5"><div className="text-[13px] text-[var(--ink-soft)]">{label}</div><div className="mt-1 text-[18px] font-semibold tabular-nums text-[var(--ink)]">{value}</div></div>;

/** The four figures of the morning. Each card is a button that opens its details in place; closing gives the focus back to it. */
export function HomeCards({ month, line, team, products, failed, work, coverage, reps, owner }: { month: string; line: Line | null; team: TeamSales | null; products: ProductSales | null; failed: boolean; work: Work; coverage: Coverage; reps: RepToday[]; owner: boolean }) {
  const [open, setOpen] = useState<Card | null>(null); const from = useRef<HTMLButtonElement | null>(null);
  const close = useCallback(() => { setOpen(null); from.current?.focus(); }, []);
  const total = coverage.reduce((s, c) => s + c.total, 0), seen = coverage.reduce((s, c) => s + c.visited, 0), cov = total ? Math.round(seen / total * 100) : null, a = coverage.find(c => c.cls === "A");
  const visits = reps.reduce((s, r) => s + r.visits, 0), planned = reps.reduce((s, r) => s + r.planned, 0), done = reps.reduce((s, r) => s + r.done, 0);
  const goal = !!line && line.target > 0, wait = failed ? "تعذر التحميل" : "جارٍ التحميل…";
  const cards: Array<{ key: Card; label: string; value: string; tag?: React.ReactNode; bar?: React.ReactNode; sub: string }> = [
    { key: "sales", label: "المبيعات", value: line ? num(line.sold) : "—", tag: goal && <PaceTag pct={line!.pace} />, bar: goal && <Track pct={line!.pct} due={line!.due} pace={line!.pace} />, sub: !line ? wait : goal ? `${line.pct}% من ${num(line.target)} ر.س` : "لا هدف لهذا الشهر" },
    { key: "projected", label: "المتوقع آخر الشهر", value: line?.projected != null ? num(line.projected) : "—", tag: line?.projectedPct != null && <PaceTag pct={line.projectedPct} />, bar: line?.projectedPct != null && <Track pct={line.projectedPct} due={null} pace={line.projectedPct} />,
      sub: !line ? wait : line.projectedPct !== null ? `${line.projectedPct}% من الهدف بالوتيرة الحالية` : line.projected === null ? "لا توقع بعد" : "لا هدف لهذا الشهر" },
    { key: "coverage", label: "تغطية الأطباء", value: cov === null ? "—" : `${cov}%`, bar: cov !== null && <Neutral pct={cov} />, sub: cov === null ? "لا أطباء مصنفون" : a ? `فئة A\u200F: ${a.visited} من ${a.total} هذا الشهر` : `${seen} من ${total} هذا الشهر` },
    { key: "visits", label: "زيارات اليوم", value: num(visits), bar: planned > 0 && <Neutral pct={done / planned * 100} />, sub: planned > 0 ? `نُفّذ ${done} من ${planned} في الخطة` : "لا خطة لليوم" },
  ];
  const need = line ? monthNeed(line, work.left) : null;
  const title = cards.find(c => c.key === open)?.label ?? "";
  return <>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">{cards.map(c => <button key={c.key} type="button" aria-haspopup="dialog" onClick={e => { from.current = e.currentTarget; setOpen(c.key); }} className="flex min-w-0 flex-col rounded-[24px] bg-[var(--surface)] p-4 text-right transition hover:bg-[var(--surface-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-strong)]">
      <span className="text-[14px] text-[var(--ink-soft)]">{c.label}</span>
      <span className="mt-1 flex w-full flex-wrap items-baseline justify-between gap-x-2"><span className="text-[24px] font-semibold leading-9 tabular-nums text-[var(--ink)] sm:text-[28px]" dir="ltr">{c.value}</span>{c.tag}</span>
      <span className="mt-auto block w-full pt-2">{c.bar || null}<span className="mt-1.5 block text-[13px] leading-5 text-[var(--ink-soft)]">{c.sub}</span></span>
    </button>)}</div>
    {open && <Sheet title={title} wide={open === "sales"} onClose={close} footer={<button type="button" className={`${btnSoft} flex-1`} onClick={close}>إغلاق</button>}>
      {open === "sales" && (team ? <SalesDetail month={month} team={team} products={products} owner={owner} /> : <p className="py-6 text-center text-[14px]">{wait}</p>)}
      {open === "projected" && (line && need ? <>
        <div className="grid grid-cols-2 gap-3">
          <Cell label="المتوقع آخر الشهر" value={line.projected !== null ? `${num(line.projected)} ر.س` : "—"} />
          <Cell label="المتبقي للهدف" value={goal ? `${num(need.remaining)} ر.س` : "لا هدف"} />
          <Cell label="المطلوب كل يوم عمل" value={!goal || need.perDay === null ? "—" : `${num(need.perDay)} ر.س`} />
          <Cell label="أيام العمل المتبقية" value={`${work.left} من ${work.total}`} />
        </div>
        <p className="mt-3 text-[13px] leading-6 text-[var(--ink-soft)]">التوقع هو مجموع توقعات المناديب بوتيرتهم الحالية، بعد خصم إجازاتهم، كما في صفحة المبيعات.</p>
      </> : <p className="py-6 text-center text-[14px]">{wait}</p>)}
      {open === "coverage" && <>
        <ul className="space-y-4 pt-1">{coverage.map(c => <li key={c.cls}><div className="mb-1.5 flex justify-between text-[14px]"><b className="font-semibold">فئة {c.cls}</b><span className="tabular-nums text-[var(--ink-soft)]">{c.visited} من {c.total} · <span dir="ltr">{Math.round(c.visited / c.total * 100)}%</span></span></div><Neutral pct={c.visited / c.total * 100} /></li>)}</ul>
        <p className="mt-3 text-[13px] text-[var(--ink-soft)]">أطباء زارهم أي مندوب هذا الشهر.</p>
        <Link href="/plans?tab=coverage" className="mt-1 inline-block py-2 text-[14px] font-semibold text-[var(--accent-text)]">صفحة التغطية ‹</Link>
      </>}
      {open === "visits" && <RepsTodayDetail team={reps} />}
    </Sheet>}
  </>;
}

/** «المبيعات مقابل الهدف»: running sales, the projection and the target line, right to left. Without the daily figures it falls back to the bar. */
export function PaceChart({ line, daily, today, failed }: { line: Line | null; daily: number[] | null; today: string; failed: boolean }) {
  const s = line && daily ? paceSeries({ today, daily, sold: line.sold, projected: line.projected, target: line.target }) : null;
  const W = 600, H = 200, x = (d: number) => W - d / s!.days * W, y = (v: number) => H - 6 - Math.max(0, v) / s!.max * (H - 16);
  const path = (p: Array<[number, number]>) => p.map(([d, v], i) => `${i ? "L" : "M"}${x(d).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const color = line ? PACE_COLOR[paceStatus(line.pace)] : "", goal = !!line && line.target > 0;
  return <section id="dash-sales" className="scroll-mt-24 rounded-[24px] bg-[var(--surface)] p-4 sm:p-5" aria-labelledby="chart-h">
    <h2 id="chart-h" className="text-[17px] font-semibold text-[var(--ink)]">المبيعات مقابل الهدف</h2>
    {!line ? <p className="py-10 text-center text-[14px] text-[var(--ink-soft)]">{failed ? "تعذر تحميل أرقام المبيعات" : "جارٍ التحميل…"}</p> : <>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-[var(--ink-soft)]">
        <li className="flex items-center gap-1.5"><i className="h-[3px] w-5 rounded-full" style={{ background: color }} />المبيعات <b className="tabular-nums text-[var(--ink)]">{short(line.sold)}</b></li>
        {line.projected !== null && <li className="flex items-center gap-1.5"><i className="w-5 border-t-[3px] border-dashed" style={{ borderColor: color }} />المتوقع <b className="tabular-nums text-[var(--ink)]">{short(line.projected)}</b></li>}
        {goal && <li className="flex items-center gap-1.5"><i className="h-[2px] w-5 bg-[var(--gold)]" />الهدف <b className="tabular-nums text-[var(--ink)]">{short(line.target)}</b></li>}
      </ul>
      {s ? <div className="mt-3">
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[180px] w-full sm:h-[210px]" role="img" aria-label={`مبيعات الشهر حتى اليوم ${num(line.sold)} ر.س${line.projected !== null ? `، والمتوقع آخر الشهر ${num(line.projected)} ر.س` : ""}${goal ? `، والهدف ${num(line.target)} ر.س` : "، ولا هدف لهذا الشهر"}`}>
            {[0, .5, 1].map(f => <line key={f} x1="0" x2={W} y1={y(s.max * f)} y2={y(s.max * f)} stroke="var(--border)" vectorEffect="non-scaling-stroke" />)}
            <path d={`${path(s.actual)}L${x(s.now)},${y(0)}L${x(0)},${y(0)}Z`} fill={color} opacity=".1" />
            {goal && <path d={path(s.goal)} fill="none" stroke="var(--gold)" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
            {s.projected.length > 0 && <path d={path(s.projected)} fill="none" stroke={color} strokeWidth="2.5" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />}
            <path d={path(s.actual)} fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <i aria-hidden className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--surface)]" style={{ background: color, left: `${x(s.now) / W * 100}%`, top: `${y(line.sold) / H * 100}%` }} />
        </div>
        <div className="relative mt-1.5 h-5 text-[13px] tabular-nums text-[var(--ink-soft)]" aria-hidden><span className="absolute right-0">1</span>
          {s.now > 3 && s.now < s.days - 3 && <span className="absolute translate-x-1/2 font-semibold text-[var(--ink)]" style={{ right: `${s.now / s.days * 100}%` }}>اليوم {s.now}</span>}<span className="absolute left-0">{s.days}</span></div>
      </div> : <div className="mt-4"><Track pct={line.pct} due={line.due} pace={line.pace} thick /><p className="mt-2 text-[13px] text-[var(--ink-soft)]">{goal ? `${line.pct}% من هدف الشهر` : "لا هدف لهذا الشهر"}</p></div>}
    </>}
  </section>;
}
