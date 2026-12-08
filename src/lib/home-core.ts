/**
 * The owner's morning screen, the pure half (no db import, so the client can use it):
 * how a rep's day reads from his visits and check-ins, and how a target row reads from the /sales views.
 */
import type { Both } from "@/lib/targets-core";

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
 * One row of «المبيعات مقابل التارجت» from a /sales row: sold and the month target in money, % of the month reached,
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
