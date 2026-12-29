"use client";
import { num, short } from "@/lib/fmt";
import { PACE_COLOR, paceStatus } from "@/lib/pace-rules";
import { paceSeries, teamLine } from "@/lib/home-core";
import { Track } from "./HomeTop";

type Line = ReturnType<typeof teamLine>;

/** «المبيعات مقابل الهدف»: running sales, the projection and the target line, right to left. Without the daily figures it falls back to the bar. */
export function PaceChart({ line, daily, today, failed }: { line: Line | null; daily: number[] | null; today: string; failed: boolean }) {
  const s = line && daily ? paceSeries({ today, daily, sold: line.sold, projected: line.projected, target: line.target }) : null;
  const W = 600, H = 200, x = (d: number) => W - d / s!.days * W, y = (v: number) => H - 6 - Math.max(0, v) / s!.max * (H - 16);
  const path = (p: Array<[number, number]>) => p.map(([d, v], i) => `${i ? "L" : "M"}${x(d).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const color = line ? PACE_COLOR[paceStatus(line.pace)] : "", goal = !!line && line.target > 0;
  return <section aria-labelledby="chart-h">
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
