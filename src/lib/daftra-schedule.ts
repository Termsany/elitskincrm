/** Hourly Daftra sync: when admins are alerted, and with what message. Pure (no database). */
export const STALE_HOURS = 6;

export type SyncState = { ok: boolean | null; last_ok_at: string | Date | null };
/** Alert when the last run failed, or the last successful sync is older than STALE_HOURS (or never happened). */
export function syncNeedsAlert(s: SyncState | undefined, now = new Date()): boolean {
  if (!s) return false;
  if (s.ok === false) return true;
  return !s.last_ok_at || now.getTime() - new Date(s.last_ok_at).getTime() > STALE_HOURS * 3600_000;
}

export function daftraAlertMessage(lastOk: string | Date | null) {
  if (!lastOk) return "تعذّرت مزامنة بيانات المبيعات مع دفترة، ولم تكتمل أي مزامنة ناجحة حتى الآن. يُرجى مراجعة حالة الربط في إعدادات المبيعات.";
  const at = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format(new Date(lastOk));
  return `تعذّرت مزامنة بيانات المبيعات مع دفترة؛ آخر مزامنة ناجحة كانت في ${at}. يُرجى مراجعة حالة الربط في إعدادات المبيعات.`;
}
