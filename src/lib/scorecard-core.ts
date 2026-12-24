/**
 * «بطاقة أداء المندوب» (pure part, safe for the browser): sales, actual visits and collection, each as actual ÷ target,
 * counted up to 100%, times its weight. The weights add up to 100.
 * An element with no positive target leaves the card «غير مكتملة»: its weight is NOT shared among the others, and
 * no final score is shown (a card of 80% and 90% with no collection target is not a 67).
 */
export const ELEMENTS = ["sales", "visits", "collection"] as const;
export type Element = typeof ELEMENTS[number];
export const ELEMENT_AR: Record<Element, string> = { sales: "المبيعات", visits: "الزيارات", collection: "التحصيل" };
export type Rules = Record<Element, number> & { daily_visits: number };
export const DEFAULT_RULES: Rules = { sales: 50, visits: 30, collection: 20, daily_visits: 10 };

export type Line = { actual: number | null; target: number | null; raw_pct: number | null; pct: number | null; weight: number; points: number | null };
export type Card = { lines: Record<Element, Line>; score: number | null; complete: boolean; missing: Element[] };

const r1 = (x: number) => Math.round(x * 10) / 10;

/** One element: the raw ratio, the ratio that counts (0–100) and its points. No positive target = nothing to measure. */
export function line(actual: number | null, target: number | null, weight: number): Line {
  if (actual === null || target === null || !(target > 0)) return { actual, target, raw_pct: null, pct: null, weight, points: null };
  const raw = actual / target * 100, pct = Math.max(0, Math.min(100, raw));
  return { actual, target, raw_pct: r1(raw), pct: r1(pct), weight, points: r1(pct * weight / 100) };
}

/** The card: points are added before rounding the total; any element without points makes the card incomplete. */
export function card(input: Record<Element, { actual: number | null; target: number | null }>, rules: Rules): Card {
  const lines = Object.fromEntries(ELEMENTS.map(k => [k, line(input[k].actual, input[k].target, rules[k])])) as Record<Element, Line>;
  const missing = ELEMENTS.filter(k => rules[k] > 0 && lines[k].points === null);
  let sum = 0;
  for (const k of ELEMENTS) { const l = lines[k]; if (l.pct !== null) sum += l.pct * l.weight / 100; }
  return { lines, complete: !missing.length, missing, score: missing.length ? null : Math.round(sum) };
}

/** Valid rules: whole numbers 0–100 that add up to 100, and 1–40 visits a day. */
export function checkRules(b: Record<string, unknown> | null): Rules | string {
  const n = (k: string) => Math.round(Number(b?.[k]));
  const r = { sales: n("sales"), visits: n("visits"), collection: n("collection"), daily_visits: n("daily_visits") };
  if (ELEMENTS.some(k => !Number.isFinite(r[k]) || r[k] < 0 || r[k] > 100)) return "يجب أن يكون كل وزن بين 0 و100";
  if (r.sales + r.visits + r.collection !== 100) return "يجب أن يكون مجموع الأوزان 100";
  if (!Number.isFinite(r.daily_visits) || r.daily_visits < 1 || r.daily_visits > 40) return "عدد الزيارات اليومية يجب أن يكون بين 1 و40";
  return r;
}
