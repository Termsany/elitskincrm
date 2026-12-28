import { addDays } from "@/lib/fmt";
import { daysBetween } from "@/lib/doctor-stage-core";

/**
 * Pure: did samples turn into orders? One clinic and one product at a time (purchases are clinic level).
 *
 * Attempt: the first sample opens a fixed window of SAMPLE_WINDOW_DAYS (90) days; every later sample of the same product to the same
 * clinic (any doctor there) inside that window joins it, adding its units. The first sample after the window opens a new
 * attempt. The attempt belongs to the first sample's doctor and day. The window does not slide with later samples, so a rep
 * cannot keep an attempt open by sampling again.
 *
 * Status (Riyadh days):
 * - existing «عميل قائم»: the clinic bought the product in the EXISTING_DAYS days before the first sample; left out of the rate
 * - converted «حوّلت لطلب»: a purchase from the first sample's day up to SAMPLE_WINDOW_DAYS days after it
 * - pending «في المهلة»: no purchase yet and the window still runs (today is at most SAMPLE_WINDOW_DAYS days after the first sample)
 * - lost «لم تتحوّل»: the window ended with no purchase
 * Sales after samples: the clinic's sales of the product (excl. VAT) inside the window of converted attempts.
 */
/** The window a sample is measured in (owner's decision, 24 Dec 2026: 90 days, the clinics reorder slower than a month).
 *  The «تابع الطلب» nudge of the doctor stages keeps its own 30 days (doctor-stage-core.SAMPLE_WINDOW_DAYS). */
export const SAMPLE_WINDOW_DAYS = 90;
export const EXISTING_DAYS = 90;
/** «أطباء يأخذون عينات دون طلب»: this many lost attempts, or this many units with nothing bought after them. */
export const LOST_FLAG = 2;
export const UNITS_FLAG = 10;

export type SampleStatus = "existing" | "converted" | "pending" | "lost";
export const SAMPLE_AR: Record<SampleStatus, string> = { existing: "عميل قائم", converted: "حوّلت لطلب", pending: "في المهلة", lost: "لم تتحوّل" };

export type SampleLine = { doctor_id: string; day: string; units: number; /** where it was given; null = the doctor's main clinic */ clinic_id?: string | null };
export type Buy = { day: string; value: number };
export type Attempt = { doctor_id: string; first: string; last: string; units: number; samples: number };
export type Judged = Attempt & { status: SampleStatus; days_left: number | null; sales: number };

/** Groups one clinic-product's sample lines (any order) into attempts. */
export function groupAttempts(lines: SampleLine[]): Attempt[] {
  const out: Attempt[] = [];
  for (const l of [...lines].sort((a, b) => a.day.localeCompare(b.day))) {
    const a = out.at(-1);
    if (a && daysBetween(a.first, l.day) <= SAMPLE_WINDOW_DAYS) { a.units += l.units; a.samples++; a.last = l.day; continue; }
    out.push({ doctor_id: l.doctor_id, first: l.day, last: l.day, units: l.units, samples: 1 });
  }
  return out;
}

/** Status of one attempt against the clinic's purchases of the product. */
export function judge(a: Attempt, buys: Buy[], today: string): Judged {
  const end = addDays(a.first, SAMPLE_WINDOW_DAYS), before = addDays(a.first, -EXISTING_DAYS);
  if (buys.some(b => b.day >= before && b.day < a.first)) return { ...a, status: "existing", days_left: null, sales: 0 };
  const inWin = buys.filter(b => b.day >= a.first && b.day <= end && b.day <= today);
  if (inWin.length) return { ...a, status: "converted", days_left: null, sales: Math.round(inWin.reduce((s, b) => s + b.value, 0) * 100) / 100 };
  const left = daysBetween(today, end);
  return left >= 0 ? { ...a, status: "pending", days_left: left, sales: 0 } : { ...a, status: "lost", days_left: null, sales: 0 };
}

export type Tally = { units: number; attempts: number; existing: number; converted: number; lost: number; pending: number; rate: number | null; sales: number };
/** Totals of some attempts. Rate = converted ÷ (converted + lost), in percent; null when none has been decided yet. */
export function tally(xs: Judged[]): Tally {
  const n = (s: SampleStatus) => xs.filter(x => x.status === s).length;
  const converted = n("converted"), lost = n("lost");
  return { units: xs.reduce((s, x) => s + x.units, 0), attempts: xs.length, existing: n("existing"), converted, lost, pending: n("pending"),
    rate: converted + lost ? Math.round(converted / (converted + lost) * 100) : null, sales: Math.round(xs.reduce((s, x) => s + x.sales, 0)) };
}

/** A doctor who takes samples without ordering: ≥ LOST_FLAG lost attempts, or ≥ UNITS_FLAG units with no attempt converted (existing customers aside). */
export function takesWithoutOrder(xs: Judged[]) {
  const open = xs.filter(x => x.status !== "existing");
  const lost = open.filter(x => x.status === "lost").length, units = open.reduce((s, x) => s + x.units, 0);
  return lost >= LOST_FLAG || (units >= UNITS_FLAG && !open.some(x => x.status === "converted"));
}
