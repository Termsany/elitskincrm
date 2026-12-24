/** Pure parts of the rep's collection follow-up: the aging buckets and the follow-up results. Importable from the browser. */
export const BUCKETS = ["current", "d30", "d60", "d90", "d120", "over"] as const;
export type Bucket = typeof BUCKETS[number];
export const BUCKET_AR: Record<Bucket, string> = { current: "لم يحلّ موعده", d30: "من 1 إلى 30 يومًا", d60: "من 31 إلى 60", d90: "من 61 إلى 90", d120: "من 91 إلى 120", over: "أكثر من 120" };
/**
 * `late` = days past the due date (0 or less = not due yet). The mirror keeps Daftra's «due after» days as a number, 0 when
 * Daftra gives none, so an invoice without terms is due on its own date; a missing due date cannot be told apart.
 */
export function bucketOf(late: number): Bucket {
  return late <= 0 ? "current" : late <= 30 ? "d30" : late <= 60 ? "d60" : late <= 90 ? "d90" : late <= 120 ? "d120" : "over";
}
export const RESULTS = ["contacted", "promised", "partial", "paid", "disputed", "no_answer"] as const;
export type Result = typeof RESULTS[number];
/** «paid» is what the customer told the rep; the balance itself only changes when Daftra records the payment. */
export const RESULT_AR: Record<Result, string> = { contacted: "تم التواصل", promised: "وعد بالسداد", partial: "سيسدد جزءًا", paid: "أفاد بأنه سدّد", disputed: "يعترض على الفاتورة", no_answer: "لم يرد" };
/** A promise needs its date and amount. */
export const needsPromise = (r: Result) => r === "promised" || r === "partial";
