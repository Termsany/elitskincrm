/**
 * «فرص البيع» (pure part, safe for the browser).
 * A person sets the stage up to «مؤكد» or «خاسر». «مفوتر جزئيًا» and «مكتمل» follow from the invoice lines matched
 * to the opportunity: open quantity = ordered − invoiced, open value = open quantity × the opportunity's net price.
 * So 10 units at 550 with 4 invoiced are 2,200 actual and 3,300 open — the ten are never counted again.
 */
export const SET_STAGES = ["qualify", "quote", "negotiate", "confirmed", "lost"] as const;
export type SetStage = typeof SET_STAGES[number];
export type Stage = SetStage | "partial" | "done";
export const STAGE_AR: Record<Stage, string> = { qualify: "تأهيل", quote: "عرض سعر", negotiate: "تفاوض", confirmed: "مؤكد", partial: "مفوتر جزئيًا", done: "مكتمل", lost: "خاسر" };
export const OPEN_STAGES = ["qualify", "quote", "negotiate", "confirmed"] as const;
export type OpenStage = typeof OPEN_STAGES[number];
export const SCENARIOS = ["low", "base", "high"] as const;
export type Scenario = typeof SCENARIOS[number];
export const SCENARIO_AR: Record<Scenario, string> = { low: "متحفظ", base: "أساسي", high: "متفائل" };
export type Probs = Record<OpenStage, Record<Scenario, number>>;
export const DEFAULT_PROBS: Probs = { qualify: { low: 5, base: 10, high: 20 }, quote: { low: 20, base: 30, high: 45 }, negotiate: { low: 45, base: 60, high: 75 }, confirmed: { low: 70, base: 80, high: 90 } };

const r2 = (x: number) => Math.round(x * 100) / 100;
export type Amounts = { stage: Stage; open_qty: number; open_value: number; invoiced_qty: number; invoiced_value: number; over: boolean };

/** What an opportunity is worth now. `over` = more was matched than ordered, a matching error to fix (never a negative value). */
export function amounts(o: { stage: SetStage; quantity: number; unit_price: number }, invoicedQty: number): Amounts {
  const inv = Math.max(0, invoicedQty), open = Math.max(0, r2(o.quantity - inv)), over = inv > o.quantity + 0.0005;
  const stage: Stage = o.stage === "lost" ? "lost" : inv <= 0 ? o.stage : open > 0 ? "partial" : "done";
  return { stage, open_qty: stage === "lost" ? 0 : open, open_value: stage === "lost" ? 0 : r2(open * o.unit_price), invoiced_qty: r2(inv), invoiced_value: r2(Math.min(inv, o.quantity) * o.unit_price), over };
}

export type Excluded = "lost" | "done" | "overdue" | "other_month";
export const EXCLUDED_AR: Record<Excluded, string> = { lost: "خاسرة", done: "مكتملة", overdue: "تأخرت دون موعد جديد", other_month: "موعدها في شهر آخر" };
/** Why an opportunity is left out of a month's estimate (null = it counts). A late one stays out until its date is set again. */
export function excluded(o: { stage: Stage; expected_date: string }, month: string, today: string): Excluded | null {
  if (o.stage === "lost") return "lost";
  if (o.stage === "done") return "done";
  if (o.expected_date < today) return "overdue";
  return o.expected_date.slice(0, 7) === month ? null : "other_month";
}
/** The stage whose chance applies: what is left of a confirmed or partly invoiced order is «مؤكد». */
export const probStage = (s: Stage): OpenStage | null => s === "partial" ? "confirmed" : (OPEN_STAGES as readonly string[]).includes(s) ? s as OpenStage : null;

/** Estimate of a month per scenario: actual so far + each counted opportunity's open value × its stage's chance. */
export function estimate(actual: number, opps: Array<{ stage: Stage; open_value: number; expected_date: string }>, probs: Probs, month: string, today: string) {
  const out = { low: actual, base: actual, high: actual } as Record<Scenario, number>; let open = 0, counted = 0;
  for (const o of opps) {
    const ps = probStage(o.stage);
    if (excluded(o, month, today) || !ps) continue;
    counted++; open += o.open_value;
    for (const s of SCENARIOS) out[s] += o.open_value * probs[ps][s] / 100;
  }
  return { actual: Math.round(actual), open: Math.round(open), counted, low: Math.round(out.low), base: Math.round(out.base), high: Math.round(out.high) };
}

/** Valid chances: whole percents 0–100 per stage, low ≤ base ≤ high. */
export function checkProbs(b: unknown): Probs | string {
  const out = {} as Probs;
  for (const st of OPEN_STAGES) {
    const row = (b as Record<string, Record<string, unknown>> | null)?.[st];
    const v = SCENARIOS.map(s => Math.round(Number(row?.[s])));
    if (v.some(x => !Number.isFinite(x) || x < 0 || x > 100)) return "يجب أن يكون كل احتمال بين 0 و100";
    if (v[0] > v[1] || v[1] > v[2]) return `في «${STAGE_AR[st]}»: المتحفظ لا يزيد على الأساسي، والأساسي لا يزيد على المتفائل`;
    out[st] = { low: v[0], base: v[1], high: v[2] };
  }
  return out;
}
