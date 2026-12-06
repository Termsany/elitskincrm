import { addDays } from "@/lib/fmt";

/**
 * Pure: where a doctor stands with one product, worked out from what already happened (the rep enters nothing).
 * Inputs are the pair's facts: presentations and samples on done visits, and the clinic's Daftra purchases of the product
 * (clinic level: every Daftra customer of the clinic). Days are Riyadh days (YYYY-MM-DD), ascending.
 *
 * Stage at a day, highest that applies:
 * - regular «منتظم»: bought in ≥2 different calendar months within the last 180 days
 * - ordering «يطلبه»: bought within the last 180 days (an older purchase alone is not a current customer)
 * - trial «جرّبه»: received a sample of it
 * - interested «مهتم»: the latest reaction to the product is interested
 * - presented «عُرض عليه»: presented at least once
 * - none «لم يُعرض عليه»
 * - refused «رافض»: the last two presentations were both not interested and nothing bought within 180 days;
 *   it overrides trial/interested/presented, never a purchase.
 */
export type Stage = "none" | "presented" | "interested" | "trial" | "ordering" | "regular" | "refused";
export type Reaction = "interested" | "neutral" | "not_interested";
export type PairFacts = { pres: Array<{ day: string; reaction: Reaction }>; samples: string[]; buys: string[] };

/** Display order: the funnel, then refused. */
export const STAGES: Stage[] = ["none", "presented", "interested", "trial", "ordering", "regular", "refused"];
export const STAGE_AR: Record<Stage, string> = { none: "لم يُعرض عليه", presented: "عُرض عليه", interested: "مهتم", trial: "جرّبه", ordering: "يطلبه", regular: "منتظم", refused: "رافض" };
/** Rank for movement: refused sits with none at the bottom. */
export const STAGE_RANK: Record<Stage, number> = { refused: 0, none: 0, presented: 1, interested: 2, trial: 3, ordering: 4, regular: 5 };
/** Purchases older than this many days do not make a current customer (ordering, regular, and the refused exception). */
export const BUY_DAYS = 180;
/** Days a sample has to turn into an order: the sample-conversion window (lib/sample-core) and the wait before «تابع الطلب». */
export const CONVERT_DAYS = 30;

const DAY = 864e5;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);

export function stageAt(f: PairFacts, asOf: string): Stage {
  const from = addDays(asOf, -BUY_DAYS);
  const buys = f.buys.filter(d => d > from && d <= asOf);
  if (buys.length) return new Set(buys.map(d => d.slice(0, 7))).size >= 2 ? "regular" : "ordering";
  const pres = f.pres.filter(p => p.day <= asOf);
  const last = pres.at(-1), before = pres.at(-2);
  if (last?.reaction === "not_interested" && before?.reaction === "not_interested") return "refused";
  if (f.samples.some(d => d <= asOf)) return "trial";
  if (last?.reaction === "interested") return "interested";
  return last ? "presented" : "none";
}

/**
 * Month-end against the month-end before. Up: the rank rose (leaving refused counts). Down: a customer (ordering, regular)
 * fell to a lower stage, or the pair became refused.
 */
export function moveOf(prev: Stage, cur: Stage): "up" | "down" | null {
  if (cur === "refused") return prev === "refused" ? null : "down";
  if (STAGE_RANK[cur] > STAGE_RANK[prev]) return "up";
  if ((prev === "ordering" || prev === "regular") && STAGE_RANK[cur] < STAGE_RANK[prev]) return "down";
  return null;
}

/**
 * The rep's next step with a pair, judged today; only on events of the last ACTION_DAYS (older ones are not a live lead):
 * interested without a sample → sample · the latest sample's CONVERT_DAYS window ended with no order → follow the order ·
 * presented with a neutral latest reaction → present again. A sample still inside its window is «في المهلة» (lib/sample-core), not an action.
 */
export type Action = "sample" | "follow_order" | "represent";
export const ACTION_AR: Record<Action, string> = { sample: "قدّم عينة", follow_order: "تابع الطلب", represent: "أعد العرض" };
export const ACTION_DAYS = 180;

export function nextAction(f: PairFacts, today: string): { action: Action; since: string } | null {
  const stage = stageAt(f, today), last = f.pres.filter(p => p.day <= today).at(-1);
  const fresh = (d: string) => daysBetween(d, today) <= ACTION_DAYS;
  if (stage === "interested" && last && fresh(last.day)) return { action: "sample", since: last.day };
  if (stage === "trial") {
    const s = f.samples.filter(d => d <= today).at(-1)!;
    return daysBetween(s, today) > CONVERT_DAYS && fresh(s) ? { action: "follow_order", since: s } : null;
  }
  if (stage === "presented" && last?.reaction === "neutral" && fresh(last.day)) return { action: "represent", since: last.day };
  return null;
}

/** «مهتمون لم يشتروا»: the latest reaction is interested, given within HOT_DAYS, and the clinic is not a current buyer of it. */
export const HOT_DAYS = 90;
export function isHot(f: PairFacts, today: string) {
  const last = f.pres.filter(p => p.day <= today).at(-1);
  const s = stageAt(f, today);
  return !!last && last.reaction === "interested" && daysBetween(last.day, today) <= HOT_DAYS && (s === "interested" || s === "trial");
}
