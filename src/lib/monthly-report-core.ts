/**
 * Pure parts of the monthly rep report (no db import, so tests and client code can use them):
 * which rep a user may see, which month is shown, and the small roll-ups the page prints.
 */
import { UUID_RE } from "@/lib/fmt";

export const MONTH_RE = /^20\d\d-(0[1-9]|1[0-2])$/;
export const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

export const shiftMonth = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
export const monthLabel = (m: string) => `${MONTHS_AR[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const monthLastDay = (m: string) => `${m}-${String(new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;

/** The month shown when none is asked for: the previous month (Riyadh `today`). */
export const defaultReportMonth = (today: string) => shiftMonth(today.slice(0, 7), -1);
/** A valid month up to the current one; anything else falls back to the previous month. */
export function parseReportMonth(raw: string | null | undefined, today: string) {
  const m = String(raw || "");
  return MONTH_RE.test(m) && m <= today.slice(0, 7) ? m : defaultReportMonth(today);
}
/** Last day the report covers: the month's last day, or today while the month is still running. */
export const reportEnd = (month: string, today: string) => month === today.slice(0, 7) ? today : monthLastDay(month);

/**
 * Who may see which report. A rep only ever sees his own (whatever `rep` asks for); an admin (incl. the sales manager)
 * any rep — `repId` null means "pick the first active rep". Anyone else is refused.
 */
export type ReportAccess = { ok: true; self: boolean; repId: string | null } | { ok: false };
export function reportAccess(user: { id: string; role: string }, requested?: string | null): ReportAccess {
  if (user.role === "sales_rep") return { ok: true, self: true, repId: user.id };
  if (user.role === "admin") return { ok: true, self: false, repId: requested && UUID_RE.test(requested) ? requested : null };
  return { ok: false };
}

export const pctOf = (a: number, b: number) => b > 0 ? Math.round(a / b * 100) : null;
/** Change in % from `prev` to `cur` (null when there is nothing to compare with). */
export const changePct = (cur: number, prev: number) => prev ? Math.round((cur - prev) / Math.abs(prev) * 100) : null;

/** Doctors in the rep's list seen this month, by class (A, B, C, then unclassified), plus the total. */
export type ClassCov = { cls: string; total: number; seen: number; pct: number | null };
export function classCoverage(rows: Array<{ cls: string | null; n: number }>): ClassCov[] {
  const m = new Map<string, { total: number; seen: number }>();
  for (const r of rows) {
    const k = ["A", "B", "C"].includes((r.cls || "").toUpperCase()) ? (r.cls || "").toUpperCase() : "—";
    const c = m.get(k) || { total: 0, seen: 0 }; c.total++; if (r.n > 0) c.seen++; m.set(k, c);
  }
  const out = ["A", "B", "C", "—"].filter(k => m.has(k)).map(k => ({ cls: k, ...m.get(k)!, pct: pctOf(m.get(k)!.seen, m.get(k)!.total) }));
  const total = out.reduce((s, x) => s + x.total, 0), seen = out.reduce((s, x) => s + x.seen, 0);
  return [...out, { cls: "all", total, seen, pct: pctOf(seen, total) }];
}

/** Rep expense claims of the month by category: submitted (all), approved (incl. paid), rejected, still pending. */
export type ExpenseLine = { category: string; submitted: number; approved: number; rejected: number; pending: number; count: number };
export function expenseRollup(rows: Array<{ category: string; status: string; amount: number; n: number }>) {
  const m = new Map<string, ExpenseLine>();
  for (const r of rows) {
    const c = m.get(r.category) || { category: r.category, submitted: 0, approved: 0, rejected: 0, pending: 0, count: 0 };
    const a = Number(r.amount) || 0;
    c.submitted += a; c.count += Number(r.n) || 0;
    if (r.status === "approved" || r.status === "reimbursed") c.approved += a;
    else if (r.status === "rejected") c.rejected += a;
    else c.pending += a;
    m.set(r.category, c);
  }
  const lines = [...m.values()].sort((a, b) => b.submitted - a.submitted);
  const total = lines.reduce((t, l) => ({ ...t, submitted: t.submitted + l.submitted, approved: t.approved + l.approved, rejected: t.rejected + l.rejected, pending: t.pending + l.pending, count: t.count + l.count }),
    { category: "الإجمالي", submitted: 0, approved: 0, rejected: 0, pending: 0, count: 0 });
  return { lines, total };
}

/**
 * Sales of the month and of the year to that month against their targets (months "YYYY-MM" → value).
 * The year-to-date % compares only the months that have a target, so months without one do not inflate it.
 */
export function salesSummary(month: string, actual: Record<string, number>, target: Record<string, number>) {
  const y = month.slice(0, 4), prev = shiftMonth(month, -1);
  const ytdMonths = (rec: Record<string, number>) => Object.keys(rec).filter(k => k.startsWith(y) && k <= month);
  const ytd = ytdMonths(actual).reduce((s, k) => s + (actual[k] || 0), 0);
  const tMonths = ytdMonths(target).filter(k => target[k] > 0);
  const ytdTarget = tMonths.reduce((s, k) => s + target[k], 0), ytdOnTarget = tMonths.reduce((s, k) => s + (actual[k] || 0), 0);
  const cur = actual[month] || 0, tgt = target[month] || 0, last = actual[prev] || 0;
  return { actual: cur, target: tgt, pct: pctOf(cur, tgt), prev: last, change: changePct(cur, last), ytd, ytdTarget, ytdOnTarget, ytdPct: pctOf(ytdOnTarget, ytdTarget), targetMonths: tMonths.length };
}

/** Notification kind of the monthly report (bell + dedupe index from migration 082). */
export const MONTHLY_REPORT_KIND = "monthly_report";
/**
 * Pure: the monthly-report notifications sent at the start of a month (`today`, Riyadh): each rep gets a link to his
 * report for the previous month, each admin / sales manager a link to the team's reps view for that month.
 * `day` (the 1st of the current month) is the dedupe key: one per person per month.
 */
export function monthlyNotifications(today: string, reps: Array<{ id: string }>, admins: Array<{ id: string }>) {
  const month = shiftMonth(today.slice(0, 7), -1), day = `${today.slice(0, 7)}-01`, label = monthLabel(month);
  return [
    ...reps.map(r => ({ user_id: r.id, day, message: `🗓️ تقريرك الشهري عن ${label} جاهز للاطلاع والتحميل بصيغة PDF`, url: `/reports/monthly?month=${month}` })),
    ...admins.map(a => ({ user_id: a.id, day, message: `🗓️ التقارير الشهرية للمناديب عن ${label} جاهزة — افتح بطاقة أي مندوب لعرض تقريره وتحميله`, url: `/admin/reports?view=reps&from=${month}-01&to=${monthLastDay(month)}` })),
  ];
}
