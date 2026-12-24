import { daysBetween, isHot, type PairFacts } from "@/lib/doctor-stage-core";
import type { Judged } from "@/lib/sample-core";
import { sar } from "@/lib/fmt";

/**
 * Pure rules of the owner's alerts (data and sending in lib/owner-alerts). Days are Riyadh days (YYYY-MM-DD).
 * - A doctor not visited: an active class-A doctor whose last done visit (lib/rep-metrics) is A_UNVISITED_DAYS or more days
 *   ago; a doctor never visited counts from the day he was added.
 * - Opportunity: a fresh «مهتم» (doctor-stage-core isHot, given within INTEREST_DAYS), or a sample attempt (lib/sample-core)
 *   still «في المهلة» from day SAMPLE_NEAR_DAY of its 90-day window (sample-core.SAMPLE_WINDOW_DAYS), i.e. days 76–90 with no order.
 * - Re-alert: an item is repeated when its state changed, or once every REALERT_DAYS while it stays the same.
 */
export const A_UNVISITED_DAYS = 14;
export const INTEREST_DAYS = 7;
export const SAMPLE_NEAR_DAY = 76;
export const REALERT_DAYS = 7;

export type ADoctorRow = { id: string; name: string; last_visit: string | null; added: string; rep_id: string | null; rep_name: string | null };
export type ADoctor = ADoctorRow & { days: number };

/** Class-A rows (already active and not paused by the team) due for the alert, longest wait first. */
export function aUnvisited(rows: ADoctorRow[], today: string): ADoctor[] {
  return rows.map(r => ({ ...r, days: daysBetween(r.last_visit ?? r.added, today) }))
    .filter(r => r.days >= A_UNVISITED_DAYS).sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));
}

/** A «مهتم» that is still an opportunity (isHot) and was given within INTEREST_DAYS. */
export function freshInterest(f: PairFacts, today: string) {
  const last = f.pres.filter(p => p.day <= today).at(-1);
  return isHot(f, today) && !!last && daysBetween(last.day, today) <= INTEREST_DAYS;
}

/** A sample attempt nearing the end of its window without an order («في المهلة»: inside the window, nothing bought). */
export const sampleNearing = (a: Pick<Judged, "status" | "first">, today: string) => a.status === "pending" && daysBetween(a.first, today) >= SAMPLE_NEAR_DAY;

export type Logged = { state: string; on: string };
/** Whether an item goes into today's alert, given what was last sent about it (a rerun the same day sends it again). */
export function dueAgain(prev: Logged | undefined, state: string, today: string, every = REALERT_DAYS) {
  return !prev || prev.state !== state || prev.on === today || daysBetween(prev.on, today) >= every;
}

/* ───── Arabic text ───── */

type Noun = { one: string; two: string; few: string; many: string };
/** «طبيب» · «طبيبان» · «3 أطباء» · «11 طبيبًا» · «100 طبيب». */
export function countOf(n: number, w: Noun) {
  if (n === 1) return w.one;
  if (n === 2) return w.two;
  const r = n % 100;
  return `${n} ${r >= 3 && r <= 10 ? w.few : r >= 11 ? w.many : w.one}`;
}
/** «يوم واحد» · «يومان» · «5 أيام» · «22 يومًا». */
export const days = (n: number) => n === 1 ? "يوم واحد" : countOf(n, { one: "يوم", two: "يومان", few: "أيام", many: "يومًا" });

export type DigestItem = { rep: string | null; text: string };
/** The headline, then one line per rep (most items first; items with no rep last): «خالد: أ، ب». */
export function digestText(headline: string, items: DigestItem[], noRep: string) {
  const by = new Map<string, string[]>();
  for (const i of items) by.set(i.rep ?? "", [...(by.get(i.rep ?? "") ?? []), i.text]);
  const lines = [...by].sort(([a, x], [b, y]) => (a ? 0 : 1) - (b ? 0 : 1) || y.length - x.length || a.localeCompare(b))
    .map(([rep, xs]) => `${rep || noRep}: ${xs.join("، ")}`);
  return [headline, ...lines].join("\n");
}

/** Where a digest opens: the doctor when it names one, the listed doctors when it names a few, else the kind's list. */
export const MAX_LINK_IDS = 40;
export function digestUrl(doctorIds: string[], fallback: string) {
  const ids = [...new Set(doctorIds)];
  if (ids.length === 1) return `/doctors/${ids[0]}`;
  return ids.length && ids.length <= MAX_LINK_IDS ? `/doctors?ids=${ids.join(",")}` : fallback;
}

export function aDoctorMessage(xs: ADoctor[]) {
  const head = `${countOf(xs.length, { one: "طبيب", two: "طبيبان", few: "أطباء", many: "طبيبًا" })} A دون زيارة منذ ${A_UNVISITED_DAYS} يومًا`;
  return digestText(head, xs.map(x => ({ rep: x.rep_name, text: `${x.name} (${x.last_visit ? days(x.days) : "لم يُزر بعد"})` })), "لم يزره أحد");
}

export type Opportunity = { doctor_id: string; doctor: string; product_id: string; product: string; rep: string | null } &
  ({ type: "interest"; since: string } | { type: "sample"; since: string; days_left: number });

export function opportunityMessage(xs: Opportunity[], today: string) {
  const head = `${countOf(xs.length, { one: "فرصة بيع", two: "فرصتا بيع", few: "فرص بيع", many: "فرصة بيع" })} تحتاج إلى متابعة`;
  const text = (o: Opportunity) => o.type === "interest" ? `${o.doctor} مهتم بـ ${o.product}`
    : `${o.doctor}: عينة ${o.product} منذ ${days(daysBetween(o.since, today))} دون طلب، ${o.days_left ? `تبقّى ${days(o.days_left)}` : "تنتهي مهلتها اليوم"}`;
  return digestText(head, xs.map(o => ({ rep: o.rep, text: text(o) })), "دون مندوب");
}

export type Stopped = { name: string; rep_name: string | null; days_since: number | null; monthly_avg: number };
export function stoppedMessage(xs: Stopped[]) {
  const n = xs.length, verb = n === 1 ? "توقف" : n === 2 ? "توقفا" : "توقفوا";
  const head = `${countOf(n, { one: "عميل", two: "عميلان", few: "عملاء", many: "عميلًا" })} ${verb} عن الطلب`;
  return digestText(head, xs.map(x => ({ rep: x.rep_name, text: `${x.name} (${x.days_since === null ? "" : `منذ ${days(x.days_since)}، `}متوسطه ${sar(x.monthly_avg)} شهريًا)` })), "دون مندوب");
}
