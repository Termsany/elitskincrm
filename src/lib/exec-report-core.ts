/**
 * The monthly executive report, pure part: turns the loaded numbers into what the PDF shows (tests/exec-report.test.ts).
 * Whole company, one closed month. Sales, customers and field work only: no cost, margin or expenses.
 */
import { pct as share } from "@/lib/fmt";
import { breakdown, change, closedMonthPeriods, lyCovered, movers, total, type Change, type Fact } from "@/lib/growth-core";
import { PACE_BEHIND_PCT, paceStatus } from "@/lib/pace-rules";
import { monthsOf } from "@/lib/targets-core";

export type Named = { name: string; rep: string | null; value12: number };
export type RepIn = { name: string; sales: number; target: number; score: number | null; planned: number; planDone: number; completed: number; required: number; covered: number };
export type DeclineIn = { name: string; rep: string | null; status: "stopped" | "declining"; days_since: number | null; change: number | null; monthly_avg: number };
export type ExecInput = {
  month: string; dataStart: string | null; facts: Fact[];
  names: { product: (k: string) => string; rep: (k: string) => string };
  /** company month targets of the report's year (YYYY-MM → money) */
  targets: Map<string, number>;
  customers: { active: number; activeBefore: number; new: Named[]; returned: number; lost: Named[]; net: number; top10: number | null; top1: number | null; topName: string | null };
  reps: RepIn[];
  declining: DeclineIn[];
  pending: { plans: number; doctors: number; orders: number; requests: number };
  gaps: { noOwner: string[]; noPrice: string[]; unlinked: { n: number; value: number }; unassigned: number };
};

/** At most `n` names, and how many more there are («و N أخرى»). */
export const cap = <T>(xs: T[], n: number) => ({ shown: xs.slice(0, n), more: Math.max(0, xs.length - n) });
export const NAMES_CAP = 12;
export const DECLINE_CAP = 5;

export type Decision = { key: "pace" | "declining" | "pending" | "gaps"; title: string; lines: string[] };

const r0 = Math.round;
/** Arabic count phrase: «مندوب واحد», «مندوبان», «3 مناديب», «11 مندوبًا». */
export const counted = (n: number, w: { one: string; two: string; few: string; many: string }) => n === 1 ? w.one : n === 2 ? w.two : n <= 10 ? `${n} ${w.few}` : `${n} ${w.many}`;
const REPS = { one: "مندوب واحد", two: "مندوبان", few: "مناديب", many: "مندوبًا" };
const CLIENTS = { one: "عميل واحد", two: "عميلان", few: "عملاء", many: "عميلًا" };
const sarTxt = (n: number) => `${r0(n).toLocaleString("en-US")} ر.س`;

/** «يحتاج قرارك»: only the items that exist. */
export function decisions(d: ExecInput, reps: ReturnType<typeof repRows>): Decision[] {
  const out: Decision[] = [];
  const behind = reps.filter(r => r.pace === "bad");
  if (behind.length) out.push({ key: "pace", title: `${counted(behind.length, REPS)} دون ${PACE_BEHIND_PCT}% من هدف الشهر`,
    lines: behind.map(r => `${r.name}: ${r.pct}% (${sarTxt(r.sales)} من ${sarTxt(r.target)})`) });
  if (d.declining.length) {
    const c = cap(d.declining, DECLINE_CAP);
    out.push({ key: "declining", title: `عملاء كبار توقفوا أو تراجعت مشترياتهم (${d.declining.length})`,
      lines: [...c.shown.map(x => `${x.name}${x.rep ? ` · ${x.rep}` : ""}: ${x.status === "stopped" ? `لم يطلب منذ ${x.days_since} يومًا` : `انخفاض ${r0(Math.abs(x.change ?? 0))}% في آخر 90 يومًا`} · متوسطه الشهري ${sarTxt(x.monthly_avg)}`),
        ...(c.more ? [`و ${c.more} أخرى`] : [])] });
  }
  const p = d.pending, pend = [[p.plans, "خطط الزيارات"], [p.orders, "طلبيات وعينات من الزيارات"], [p.doctors, "طلبات إضافة أطباء أو تعديلهم"], [p.requests, "طلبات الموظفين"]] as const;
  if (pend.some(([n]) => n > 0)) out.push({ key: "pending", title: "بانتظار الاعتماد", lines: pend.filter(([n]) => n > 0).map(([n, l]) => `${l}: ${n}`) });
  const g = d.gaps, gl: string[] = [];
  if (g.noOwner.length) gl.push(`منتجات بلا مندوب مسؤول: ${g.noOwner.join("، ")}`);
  if (g.noPrice.length) gl.push(`منتجات غير مربوطة بسعر دفترة: ${g.noPrice.join("، ")}`);
  if (g.unlinked.n) gl.push(`${counted(g.unlinked.n, CLIENTS)} في دفترة دون ربط بعيادة، بمبيعات ${sarTxt(g.unlinked.value)} هذا الشهر`);
  if (g.unassigned > 0) gl.push(`مبيعات الشهر بلا مندوب: ${sarTxt(g.unassigned)}`);
  if (gl.length) out.push({ key: "gaps", title: "بيانات ناقصة تؤثر في الأرقام", lines: gl });
  return out;
}

/** The reps table: sales against target, the monthly score, planned visits done and coverage, by score. */
export function repRows(reps: RepIn[]) {
  return reps.map(r => {
    const pct = share(r.sales, r.target);
    return { ...r, pct, pace: r.target > 0 ? paceStatus(pct) : "none" as const, plan: share(r.planDone, r.planned), coverage: share(r.covered, r.required) };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.sales - a.sales);
}

/** Everything the PDF shows, from the loaded numbers. */
export function buildExecReport(d: ExecInput) {
  const p = closedMonthPeriods(d.month), monthCov = lyCovered(d.dataStart, p.month.ly), ytdCov = lyCovered(d.dataStart, p.ytd.ly);
  const months = monthsOf(Number(d.month.slice(0, 4))).filter(m => m <= d.month);
  const target = { month: d.targets.get(d.month) ?? 0, ytd: months.reduce((s, m) => s + (d.targets.get(m) ?? 0), 0) };
  const sales: { month: Change; ytd: Change } = {
    month: change(total(d.facts, p.month.cur), monthCov ? total(d.facts, p.month.ly) : null),
    ytd: change(total(d.facts, p.ytd.cur), ytdCov ? total(d.facts, p.ytd.ly) : null),
  };
  const named = (rows: ReturnType<typeof breakdown>, name: (k: string) => string) => rows.map(r => ({ ...r, name: name(r.key) }));
  const reps = repRows(d.reps);
  return {
    month: d.month, dataStart: d.dataStart, covered: { month: monthCov, ytd: ytdCov },
    sales, target, achieved: { month: share(sales.month.cur, target.month), ytd: share(sales.ytd.cur, target.ytd) },
    movers: {
      products: movers(named(breakdown(d.facts, p.month, f => f.product, monthCov), d.names.product)),
      reps: movers(named(breakdown(d.facts, p.month, f => f.rep, monthCov), d.names.rep)),
    },
    customers: { ...d.customers, newList: cap(d.customers.new, NAMES_CAP), lostList: cap(d.customers.lost, NAMES_CAP) },
    reps,
    decisions: decisions(d, reps),
  };
}
export type ExecReport = ReturnType<typeof buildExecReport>;
