/**
 * Customer movement (pure: no db import; definitions tested in tests/customer-movement.test.ts).
 * The unit is the Daftra customer; a purchase is a day with sales on its invoices (daftra_sales_v: fully refunded
 * invoices skipped, refunds netted out). With W = 90 days:
 * - active on day d: bought within the W days ending on d (a purchase p with d − W < p ≤ d)
 * - new in month M: the first purchase ever falls in M
 * - returned in M: a purchase in M more than W days after the one before it (and not new)
 * - lost in M: a purchase followed by no other within W days, whose day p + W (the day it stops being active) falls
 *   in M, up to the as-of day
 * - net = new + returned − lost, which equals the change in active customers over the month
 * - concentration: the share of the top 10 customers, and of the single largest, in trailing-12-month sales
 */
import { addDays } from "@/lib/fmt";
import { monthEnd } from "@/lib/targets-core";

export const ACTIVE_DAYS = 90;
export type Purchases = Map<string, string[]>; // customer → purchase days, ascending, distinct

/** Purchase days per customer from (customer, day) rows of positive sales. */
export function purchaseDays(rows: Array<{ client: string; day: string; v: number }>): Purchases {
  const by = new Map<string, Set<string>>();
  for (const r of rows) if (r.v > 0) { const s = by.get(r.client) || new Set<string>(); s.add(r.day); by.set(r.client, s); }
  return new Map([...by].map(([k, s]) => [k, [...s].sort()]));
}

export function isActive(days: string[], d: string) {
  const since = addDays(d, -ACTIVE_DAYS);
  return days.some(p => p > since && p <= d);
}

export type MonthClass = { new: boolean; returned: boolean; lost: boolean };
/** One customer's movement in month M, counting only what happened up to `asOf`. */
export function classify(days: string[], month: string, asOf: string): MonthClass {
  const from = `${month}-01`, end = monthEnd(month), to = end < asOf ? end : asOf;
  const inM = (d: string) => d >= from && d <= to;
  const isNew = days.length > 0 && inM(days[0]);
  let returned = false, lost = false;
  for (let i = 0; i < days.length; i++) {
    const p = days[i], next = days[i + 1], lapse = addDays(p, ACTIVE_DAYS);
    if (i > 0 && inM(p) && p > addDays(days[i - 1], ACTIVE_DAYS)) returned = true;
    if (inM(lapse) && (!next || next > lapse)) lost = true;
  }
  return { new: isNew, returned: returned && !isNew, lost };
}

export type Movement = { new: string[]; returned: string[]; lost: string[]; net: number; active: number; activeBefore: number };
/** Month M for every customer: who is new, returned and lost, the net, and the active count at the end (as of) and before M. */
export function movement(p: Purchases, month: string, asOf: string): Movement {
  const out: Movement = { new: [], returned: [], lost: [], net: 0, active: 0, activeBefore: 0 };
  const end = monthEnd(month) < asOf ? monthEnd(month) : asOf, before = addDays(`${month}-01`, -1);
  for (const [k, days] of p) {
    const c = classify(days, month, asOf);
    if (c.new) out.new.push(k);
    if (c.returned) out.returned.push(k);
    if (c.lost) out.lost.push(k);
    if (isActive(days, end)) out.active++;
    if (isActive(days, before)) out.activeBefore++;
  }
  out.net = out.new.length + out.returned.length - out.lost.length;
  return out;
}

/** Share (whole %) of the top 10 customers and of the largest one in a set of sales values; null without sales. */
export function concentration(values: number[]) {
  const v = values.filter(x => x > 0).sort((a, b) => b - a), sum = v.reduce((s, x) => s + x, 0);
  if (!sum) return { top10: null, top1: null, total: 0, customers: 0 };
  return { top10: Math.round(v.slice(0, 10).reduce((s, x) => s + x, 0) / sum * 100), top1: Math.round(v[0] / sum * 100), total: Math.round(sum), customers: v.length };
}

/** Movement needs W days of history before a month: earlier months would count every old customer as new. */
export const movementReliable = (dataStart: string | null, month: string) => !!dataStart && `${month}-01` >= addDays(dataStart, ACTIVE_DAYS);
