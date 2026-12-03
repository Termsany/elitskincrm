/**
 * One short wording for a clinic's Daftra account wherever it appears in a list or while starting a visit
 * (the purchases card lives on the doctor page).
 */
export type ClinicFacts = { overdue?: number; unpaid?: number; oldest?: number | null; status?: string | null; days_since?: number | null; change?: number | null; due?: boolean; top?: string[] };
export type ClinicLine = { tone: "bad" | "warn" | "info" | "ok"; text: string };
const sar = (n: number) => `${Math.round(n).toLocaleString("en-US")} ر.س`;

/** Ordering rhythm only. Money is not shown in lists; see overdueLine for the one place it appears (recording an order). */
export function clinicLines(f: ClinicFacts): ClinicLine[] {
  const out: ClinicLine[] = [];
  if (f.status === "stopped") out.push({ tone: "warn", text: `توقفت العيادة عن الطلب منذ ${f.days_since} يوم` });
  else if (f.status === "declining") out.push({ tone: "warn", text: `تراجع طلب العيادة ${Math.abs(Math.round(f.change ?? 0))}%` });
  else if (f.due) out.push({ tone: "warn", text: "حان موعد طلب العيادة" });
  else if (f.days_since !== null && f.days_since !== undefined) out.push({ tone: "ok", text: `آخر طلب للعيادة منذ ${f.days_since} يوم${f.top?.length ? ` · ${f.top.slice(0, 2).join("، ")}` : ""}` });
  return out;
}
export const LINE_TONE: Record<ClinicLine["tone"], string> = { bad: "bg-red-50 text-red-800 ring-red-200", warn: "bg-amber-50 text-amber-900 ring-amber-200", info: "bg-sky-50 text-sky-900 ring-sky-200", ok: "bg-emerald-50 text-emerald-800 ring-emerald-200" };
export const LINE_TEXT: Record<ClinicLine["tone"], string> = { bad: "text-red-700", warn: "text-amber-700", info: "text-sky-800", ok: "text-emerald-700" };

/** The clinic's overdue balance, shown only while the rep records a new order. */
export function overdueLine(f: Pick<ClinicFacts, "overdue" | "oldest">): ClinicLine | null {
  return (f.overdue || 0) > 0 ? { tone: "bad", text: `قبل الطلب: على العيادة ${sar(f.overdue!)} متأخرة${f.oldest && f.oldest > 0 ? ` منذ ${f.oldest} يوم` : ""}` } : null;
}
