import { addDays } from "@/lib/fmt";
import { weekStartOf } from "@/lib/plan-week-core";

/**
 * Pure: what became of every planned visit, one answer per item, so «الالتزام» is not one blended figure.
 * The items are those of counted plans (rep-metrics countedPlan: sent, never a draft or a rejected plan) and an item is
 * done by the same rule as rep-metrics itemDone: its linked done visit, or, with no link, a free done visit to the doctor
 * in the item's Sun–Sat week, the week's free visits answering its free items in date order.
 *
 * - on_day «في موعدها»: done on the planned day
 * - early «مبكرة»: done before the planned day
 * - late «معوّضة»: done after the planned day
 * - unable «متعذرة»: not done, and the rep recorded a postponed or cancelled visit to the doctor in the item's week
 * - missed «فائتة»: not done, no such attempt, and the planned day is behind us
 * - open «لم يحن موعدها»: not done and planned for today or later
 * A done visit that answers no item is «خارج الخطة».
 * Daily % = on_day ÷ items already due (planned − open). Weekly % = done ÷ planned, the figure rep-metrics planAdherence gives.
 */
export type Fate = "on_day" | "early" | "late" | "unable" | "missed" | "open";
export const FATE_AR: Record<Fate, string> = { on_day: "في موعدها", early: "مبكرة", late: "معوّضة", unable: "متعذرة", missed: "فائتة", open: "لم يحن موعدها" };

export type CItem = { id: string; rep_id: string; doctor_id: string; day: string; /** has a row in plan_item_visits */ linked: boolean; /** day of the linked visit when it is done */ link_day: string | null };
export type CVisit = { id: string; rep_id: string; doctor_id: string; day: string; at: string; done: boolean; /** done, not linked and never unlinked by a person */ free: boolean; /** linked to an item of a counted plan */ planned: boolean };
export type Judged = CItem & { fate: Fate; visit_day: string | null };
export type RepCommitment = { rep_id: string; planned: number; done: number; due: number; outside: number; daily: number | null; weekly: number | null } & Record<Fate, number>;

const key = (rep: string, doctor: string, week: string) => `${rep}|${doctor}|${week}`;
const pct = (a: number, b: number) => b > 0 ? Math.round(a / b * 100) : null;

/**
 * Judges the items and finds the visits outside the plan. `items` and `visits` must cover the whole Sun–Sat weeks that
 * touch [from, to] (a visit on Thursday can answer Monday's item); only items and visits dated in [from, to] are returned and counted.
 */
export function commitment(items: CItem[], visits: CVisit[], today: string, from: string, to: string) {
  const byWeek = <T extends { rep_id: string; doctor_id: string; day: string }>(xs: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) { const k = key(x.rep_id, x.doctor_id, weekStartOf(x.day)); m.set(k, [...(m.get(k) ?? []), x]); }
    return m;
  };
  const free = byWeek(visits.filter(v => v.free).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)));
  const tried = byWeek(visits.filter(v => !v.done));
  const freeItems = byWeek(items.filter(i => !i.linked).sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id)));
  const used = new Set<string>(), answer = new Map<string, string>();
  for (const [k, its] of freeItems) (free.get(k) ?? []).slice(0, its.length).forEach((v, n) => { used.add(v.id); answer.set(its[n].id, v.day); });

  const inRange = (d: string) => d >= from && d <= to;
  const judged: Judged[] = items.filter(i => inRange(i.day)).map(i => {
    const visit_day = i.linked ? i.link_day : answer.get(i.id) ?? null;
    const fate: Fate = visit_day ? (visit_day === i.day ? "on_day" : visit_day < i.day ? "early" : "late")
      : tried.has(key(i.rep_id, i.doctor_id, weekStartOf(i.day))) ? "unable" : i.day < today ? "missed" : "open";
    return { ...i, fate, visit_day };
  });
  const outside = visits.filter(v => v.done && inRange(v.day) && !v.planned && !used.has(v.id));

  const reps = new Map<string, RepCommitment>();
  const row = (rep_id: string) => {
    if (!reps.has(rep_id)) reps.set(rep_id, { rep_id, planned: 0, done: 0, due: 0, outside: 0, daily: null, weekly: null, on_day: 0, early: 0, late: 0, unable: 0, missed: 0, open: 0 });
    return reps.get(rep_id)!;
  };
  for (const j of judged) { const r = row(j.rep_id); r.planned++; r[j.fate]++; }
  for (const v of outside) row(v.rep_id).outside++;
  for (const r of reps.values()) {
    r.done = r.on_day + r.early + r.late; r.due = r.planned - r.open;
    r.daily = pct(r.on_day, r.due); r.weekly = pct(r.done, r.planned);
  }
  return { reps: [...reps.values()], items: judged, outside };
}

/** The whole Sun–Sat weeks that touch [from, to]. */
export const weeksAround = (from: string, to: string) => ({ start: weekStartOf(from), end: addDays(weekStartOf(to), 6) });
