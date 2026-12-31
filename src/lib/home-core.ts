/**
 * The owner's morning screen, the pure half (no db import, so the client can use it):
 * how a rep's day reads from his visits and check-ins, and how a target row reads from the /sales views.
 */
import { daysInMonth, monthEnd, workDays, type Both } from "@/lib/targets-core";

/** A moment of the day: epoch ms and its Riyadh clock time (HH:MM). */
export type Stamp = { at: number; hm: string };
export type RepState = "active" | "paused" | "done" | "idle" | "off";

/** No activity for this long and the rep reads as paused. */
export const PAUSED_MIN = 180;

/**
 * A rep's day so far. He started with his first check-in or done visit; his last activity is the latest of either.
 * Not started: «idle» on a work day, «off» on leave, at the office or on a weekend. Done: the day's plan is done and no
 * check-in is left open. A check-in alone is not a visit: it starts the day but never counts toward the plan.
 */
export function repDay(i: { visits: Stamp[]; checkins: Stamp[]; open: number; planned: number; done: number; idle: boolean }, now = Date.now()) {
  const all = [...i.visits, ...i.checkins].sort((a, b) => a.at - b.at);
  const first = all[0] ?? null, last = all[all.length - 1] ?? null;
  const sinceMin = last ? Math.max(0, Math.round((now - last.at) / 60000)) : null;
  const state: RepState = !first ? (i.idle ? "idle" : "off")
    : i.planned > 0 && i.done >= i.planned && i.open === 0 ? "done"
    : sinceMin !== null && sinceMin > PAUSED_MIN ? "paused" : "active";
  return { state, startedAt: first?.hm ?? null, lastAt: last?.hm ?? null, sinceMin };
}

/**
 * One row of «المبيعات مقابل الهدف» from a /sales row: sold and the month target in money, % of the month reached,
 * where the month should be by today (% of the target, by working days), and the pace, sales ÷ target to date — the
 * scale «الفريق» on /sales colours by.
 */
export function targetRow(target: Both, sales: Both, toDate: Both) {
  const t = target.amount ?? 0, s = sales.amount ?? 0, d = toDate.amount ?? 0;
  return {
    sold: Math.round(s), target: Math.round(t),
    pct: t > 0 ? Math.round(s / t * 100) : null,
    due: t > 0 ? Math.min(100, Math.round(d / t * 100)) : null,
    pace: d > 0 ? Math.round(s / d * 100) : null,
  };
}

/** The total line: the team's target row plus the month end at the current pace (the sum of the reps' projections; null outside the current month). */
export function teamLine(total: { target: Both; due: Both; sales: Both }, reps: Array<{ projected: Both | null }>) {
  const p = reps.filter(r => r.projected);
  const projected = p.length ? Math.round(p.reduce((s, r) => s + (r.projected!.amount ?? 0), 0)) : null;
  const row = targetRow(total.target, total.sales, total.due);
  return { ...row, projected, projectedPct: projected !== null && row.target > 0 ? Math.round(projected / row.target * 100) : null };
}

/** The month's working days (Sun–Thu, the team's calendar): how many there are, how many have come, how many are left after today. */
export function monthWork(month: string, today: string) {
  const all = workDays(`${month}-01`, monthEnd(month)), passed = all.filter(d => d <= today).length;
  return { total: all.length, passed, left: all.length - passed };
}
/** What is still missing and what each remaining working day must bring, from the same sales and target as the card. */
export function monthNeed(line: { sold: number; target: number }, left: number) {
  const remaining = Math.max(0, line.target - line.sold);
  return { remaining, perDay: left > 0 ? Math.round(remaining / left) : null };
}

/**
 * The chart «المبيعات مقابل الهدف»: running sales by day up to today, the projection from today to the month's end, and
 * the target spread over the working days. The figures are the page's own (`sold`, `projected`, `target`); `daily` only
 * gives the shape, so today's point is always the number on the card.
 */
export function paceSeries(i: { today: string; daily: number[]; sold: number; projected: number | null; target: number }) {
  const month = i.today.slice(0, 7), n = daysInMonth(month), now = Number(i.today.slice(8, 10));
  const work = workDays(`${month}-01`, monthEnd(month)).map(d => Number(d.slice(8, 10))), total = work.length;
  let run = 0;
  const actual: Array<[number, number]> = [[0, 0]];
  for (let d = 1; d <= now; d++) { run += i.daily[d - 1] ?? 0; actual.push([d, d === now ? i.sold : run]); }
  const goal: Array<[number, number]> = i.target > 0 ? Array.from({ length: n + 1 }, (_, d) => [d, i.target * work.filter(w => w <= d).length / Math.max(1, total)]) : [];
  const left = work.filter(w => w > now), projected: Array<[number, number]> = [];
  if (i.projected !== null && now < n) for (let d = now; d <= n; d++) projected.push([d, i.sold + (i.projected - i.sold) * (left.length ? left.filter(w => w <= d).length / left.length : (d - now) / (n - now))]);
  const max = Math.max(1, i.target, i.projected ?? 0, ...actual.map(p => p[1]));
  return { days: n, now, max, actual, goal, projected };
}

/* ───────────── the six cards of the home ───────────── */

/** «زيارات بلا بيع»: this many done visits to a doctor in the last NO_SALE_DAYS days with no Daftra sale to a clinic he was visited in. */
export const NO_SALE_VISITS = 3;
export const NO_SALE_DAYS = 90;
/**
 * Daftra sells to clinics, not doctors, so only visits in clinics linked to Daftra are judged: `linked` counts those,
 * and `sale` says whether any clinic he was visited in bought during the period.
 */
export const visitsWithoutSale = (d: { linked: number; sale: boolean }) => !d.sale && d.linked >= NO_SALE_VISITS;

/** Whole days between two YYYY-MM-DD days. */
export const daysSince = (day: string, today: string) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);

/** The average progress of open tasks, in whole percent; null when none is open. */
export const avgProgress = (xs: Array<{ progress: number }>) => xs.length ? Math.round(xs.reduce((s, x) => s + Math.max(0, Math.min(100, x.progress)), 0) / xs.length) : null;
