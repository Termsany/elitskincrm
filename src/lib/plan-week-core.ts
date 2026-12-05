import { addDays } from "@/lib/fmt";
/** Pure helpers for the weekly plan (rep "my plan", the admin team board, the calendar). Saudi week: Sun–Thu, Fri/Sat closed unless the rep opens them. */
export { addDays };
const t = (d: string) => Date.parse(`${d.slice(0, 10)}T12:00:00Z`);
export const weekday = (d: string) => new Date(t(d)).getUTCDay();
/** Friday or Saturday: closed unless the rep opened it. */
export const isClosedDay = (d: string) => weekday(d) >= 5;
/** Sunday of the week that holds `d`. */
export const weekStartOf = (d: string) => addDays(d, -weekday(d));

/** The week to show: this week's Sunday; on Fri/Sat the coming week. */
export function currentWeekStart(today: string) { const wd = weekday(today); return wd >= 5 ? addDays(today, 7 - wd) : addDays(today, -wd); }
/** Sunday of the week after `today`. */
export const nextWeekStart = (today: string) => addDays(weekStartOf(today), 7);
/** Sun–Thu of the week starting `sunday`. */
export const weekDays = (sunday: string) => [0, 1, 2, 3, 4].map(i => addDays(sunday, i));
/** Sun–Sat of the week starting `sunday`. */
export const fullWeek = (sunday: string) => [0, 1, 2, 3, 4, 5, 6].map(i => addDays(sunday, i));
/** Work days left this week and next week (from today), for "add to which day" pickers. */
export const planDays = (today: string) => { const s = currentWeekStart(today); return [...weekDays(s), ...weekDays(addDays(s, 7))].filter(d => d >= today); };
export const DAY_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

/** One label per plan status, used by every screen. */
export const PLAN_STATUS: Record<string, string> = {
  none: "لا توجد خطة", draft: "مسودة", pending: "بانتظار الاعتماد", approved: "معتمدة", needs_revision: "مطلوب تعديلها", rejected: "مرفوضة",
};
/** Older plans can be daily or monthly; new plans are weekly. */
export const planPeriodLabel = (period: string) => period === "daily" ? "يومية" : period === "monthly" ? "شهرية" : "أسبوعية";

export type ItemState = "done" | "missed" | "today" | "upcoming";
export function itemState(date: string, today: string, done: boolean): ItemState { return done ? "done" : date < today ? "missed" : date === today ? "today" : "upcoming"; }

/** Rep's pace: share of the visits due so far that got done, and where the week lands at that rate. */
export function pace(all: Array<{ date: string; done: boolean; excused?: boolean }>, today: string) {
  // visits covered by logged office time aren't expected any more
  const items = all.filter(i => !i.excused), excused = all.length - items.length;
  const dueSoFar = items.filter(i => i.date < today || (i.date === today && i.done));
  const done = items.filter(i => i.done).length, missed = items.filter(i => !i.done && i.date < today).length;
  const rate = dueSoFar.length ? dueSoFar.filter(i => i.done).length / dueSoFar.length : 1;
  const remaining = items.filter(i => !i.done && i.date >= today).length;
  const projected = Math.min(items.length, done + Math.round(remaining * rate));
  const label = !items.length ? "none" : missed === 0 ? "ok" : missed / Math.max(1, dueSoFar.length) > 0.4 ? "risk" : "behind";
  return { done, missed, planned: items.length, projected, rate: Math.round(rate * 100), label: label as "ok" | "behind" | "risk" | "none", excused };
}

/** Which not-done visits on days with office time are excused: per day, the share of that day's plan the office time took (8h day). */
export function excusedIds(items: Array<{ id: string; date: string; done: boolean }>, office: Record<string, number>, today: string, dayMin = 480): Set<string> {
  const out = new Set<string>();
  for (const [date, min] of Object.entries(office)) {
    if (date > today || min <= 0) continue;
    const day = items.filter(i => i.date === date);
    const cap = Math.round(day.length * Math.min(dayMin, min) / dayMin);
    for (const i of day.filter(x => !x.done).slice(0, cap)) out.add(i.id);
  }
  return out;
}

type CheckItem = { doctor_id: string; date: string; cls: string | null };
export type Check = { ok: boolean; text: string };
/** Quick review chips for a plan waiting for approval. */
export function planChecks(items: CheckItem[], days: string[], aDue: number): Check[] {
  const out: Check[] = [];
  const aIn = new Set(items.filter(i => i.cls === "A").map(i => i.doctor_id)).size;
  if (aDue > 0) out.push({ ok: aIn >= aDue, text: `أطباء A ${aIn}/${aDue}` });
  else out.push({ ok: true, text: `${aIn} أطباء A` });
  const per = new Map<string, number>(); for (const i of items) per.set(i.doctor_id, (per.get(i.doctor_id) || 0) + 1);
  const cRep = items.filter(i => i.cls === "C" && (per.get(i.doctor_id) || 0) > 1).map(i => i.doctor_id);
  if (new Set(cRep).size) out.push({ ok: false, text: `${new Set(cRep).size} أطباء C متكررون` });
  const empty = days.filter(d => !items.some(i => i.date === d));
  if (empty.length) out.push({ ok: false, text: `${empty.map(d => DAY_AR[weekday(d)]).join(" و")} ${empty.length > 1 ? "فارغة" : "فارغ"}` });
  const dup = items.some((i, k) => items.findIndex(j => j.doctor_id === i.doctor_id && j.date === i.date) !== k);
  out.push(dup ? { ok: false, text: "طبيب متكرر في اليوم نفسه" } : { ok: true, text: "لا يوجد تكرار في اليوم نفسه" });
  const heavy = days.filter(d => items.filter(i => i.date === d).length > 10);
  if (heavy.length) out.push({ ok: false, text: `${heavy.map(d => DAY_AR[weekday(d)]).join(" و")} به أكثر من 10 زيارات` });
  return out;
}

/** Required visits per month for each doctor class, per rep (admin-editable, stored in plan_frequencies). */
export const FREQ_DEFAULT: Record<string, number> = { A: 4, B: 2, C: 1 };
export const need = (cls: string | null, f: Record<string, number>) => f[(cls || "").toUpperCase()] ?? f.C ?? 1;
const CLS_RANK: Record<string, number> = { A: 0, B: 1, C: 2 };

export type DueSource = { id: string; name: string; clinic_name: string | null; city: string | null; classification: string | null; last_visit: string | null; paused: boolean;
  prio: { score: number; reason: string; icon: string; tone: string } };
export type DueDoctor = { doctor_id: string; name: string; clinic: string; city: string; cls: string | null; last: string | null; done: number; required: number;
  reason: string; icon: string; tone: string; score: number; planned: string | null };

/**
 * The doctors a rep still owes visits this month (each rep sells his own product, so it is counted per rep per doctor),
 * in the shared priority order; ties go to the doctor furthest behind, then by class.
 */
export function dueDoctors(rows: DueSource[], monthDone: Map<string, number>, freq: Record<string, number>, planned: Map<string, string>): DueDoctor[] {
  return rows.filter(d => !d.paused).map(d => {
    const cls = d.classification ? d.classification.toUpperCase() : null;
    return { doctor_id: d.id, name: d.name, clinic: d.clinic_name || "", city: (d.city || "").trim(), cls, last: d.last_visit ? String(d.last_visit).slice(0, 10) : null,
      done: monthDone.get(d.id) || 0, required: need(cls, freq), reason: d.prio.reason, icon: d.prio.icon, tone: d.prio.tone, score: d.prio.score, planned: planned.get(d.id) || null };
  }).filter(d => d.done < d.required)
    .sort((a, b) => b.score - a.score || (b.required - b.done) - (a.required - a.done) || (CLS_RANK[a.cls || ""] ?? 3) - (CLS_RANK[b.cls || ""] ?? 3) || a.name.localeCompare(b.name, "ar"));
}

type ClassProgress = { cls: string; doctors: number; required: number; done: number };
/** This month per class: visits required of the rep and visits done (a doctor counts up to his requirement). */
export function classProgress(rows: Array<{ id: string; classification: string | null; paused: boolean }>, monthDone: Map<string, number>, freq: Record<string, number>): ClassProgress[] {
  return ["A", "B", "C"].map(cls => {
    const docs = rows.filter(d => !d.paused && (d.classification || "C").toUpperCase() === cls);
    const n = need(cls, freq);
    return { cls, doctors: docs.length, required: docs.length * n, done: docs.reduce((s, d) => s + Math.min(monthDone.get(d.id) || 0, n), 0) };
  });
}

type CoverageRow = { rep_id: string; doctor_id: string; cls: string | null; n: number };
/**
 * Pure: the month's coverage from per rep × doctor visit counts. Per rep and class: visits required, done (capped at the requirement)
 * and doctors behind. A rep is behind on a doctor when he has fewer visits than the requirement prorated to today (`frac`).
 * Per doctor: visits by each rep, and how many reps are behind on him.
 */
export function coverageSummary(rows: CoverageRow[], freq: Record<string, number>, frac: number) {
  const reps = new Map<string, { classes: Array<ClassProgress & { behind: number }>; required: number; done: number }>();
  const docs = new Map<string, { id: string; cls: string; need: number; visits: number; byRep: Record<string, number>; behind: number }>();
  for (const r of rows) {
    const cls = (r.cls || "C").toUpperCase(), n = need(cls, freq), late = r.n < Math.floor(n * frac);
    const rep = reps.get(r.rep_id) || { classes: ["A", "B", "C"].map(c => ({ cls: c, doctors: 0, required: 0, done: 0, behind: 0 })), required: 0, done: 0 };
    const c = rep.classes.find(x => x.cls === cls) || rep.classes[2];
    c.doctors++; c.required += n; c.done += Math.min(r.n, n); if (late) c.behind++;
    rep.required += n; rep.done += Math.min(r.n, n);
    reps.set(r.rep_id, rep);
    const d = docs.get(r.doctor_id) || { id: r.doctor_id, cls, need: n, visits: 0, byRep: {}, behind: 0 };
    d.byRep[r.rep_id] = r.n; d.visits += r.n; if (late) d.behind++;
    docs.set(r.doctor_id, d);
  }
  return { reps, doctors: [...docs.values()].sort((a, b) => (CLS_RANK[a.cls] ?? 3) - (CLS_RANK[b.cls] ?? 3) || b.behind - a.behind || a.visits - b.visits) };
}
