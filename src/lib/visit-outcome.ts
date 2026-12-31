/**
 * The result tapped on the visit form. A result that promises something needs the next step and its date, so no
 * interested doctor is left without a follow-up. Pure: the form and the API apply the same rule.
 */
export const OUTCOME_IDS = ["interested", "quote", "samples", "trial", "followup", "price", "competitor", "no", "later", "absent"] as const;
export type OutcomeId = typeof OUTCOME_IDS[number];
/** The result in words, on the form and wherever a visit's result is listed. */
export const OUTCOME_AR: Record<OutcomeId, string> = {
  interested: "مهتم", quote: "طلب عرض سعر", samples: "طلب عينات", trial: "سيجرب مع المرضى", followup: "يحتاج متابعة", price: "متحفظ على السعر", competitor: "يتعامل مع منافس",
  no: "غير مهتم", later: "تأجلت", absent: "الطبيب غير موجود",
};
/** The next step suggested for each such result; the rep can rewrite it. */
export const NEXT_STEP: Partial<Record<OutcomeId, string>> = {
  interested: "متابعة اهتمام الطبيب وتزويده بالتفاصيل", quote: "إرسال عرض السعر", samples: "توصيل العينات المطلوبة", trial: "السؤال عن نتيجة التجربة مع المرضى", followup: "متابعة مع الطبيب",
};
export const needsNextStep = (outcome: string | null | undefined): outcome is OutcomeId => !!outcome && Object.prototype.hasOwnProperty.call(NEXT_STEP, outcome);
/** The message when a next step is owed and missing, else null. */
export function nextStepError(outcome: string | null | undefined, followUpAt: string | null | undefined, followUpNote: string | null | undefined): string | null {
  if (!needsNextStep(outcome)) return null;
  if (!followUpAt) return "هذه النتيجة تحتاج إلى موعد للخطوة التالية";
  if (String(followUpNote ?? "").trim().length < 3) return "اكتب المطلوب في الخطوة التالية";
  return null;
}
