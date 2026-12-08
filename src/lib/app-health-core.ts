import { createHash } from "node:crypto";

/** Pure rules of the system health monitor (lib/app-health): grouping, secret stripping, the digest and backup freshness. */

/** An API answer slower than this is recorded as slow. */
export const SLOW_MS = 3000;
/** A daily backup older than this (hours) is late: a day plus two hours of slack for the cron. */
export const BACKUP_MAX_AGE_H = 26;
/** A group already reported comes back in the digest when it grew by at least this many and at least doubled. */
export const SPIKE_MIN = 10;
/** Error lines named in the digest; the rest are counted. */
const DIGEST_LINES = 5;

const MASKS: Array<[RegExp, string]> = [
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1***@"], // credentials in a URL (postgres://user:pass@host)
  [/\bBearer\s+[\w.~+/=-]+/gi, "Bearer ***"],
  [/\b(password|passwd|pwd|secret|token|api[_-]?key|authorization|cookie|session)(["']?\s*[=:]\s*)(?!Bearer \*\*\*)("[^"]*"|'[^']*'|[^\s,;&}\])"']+)/gi, "$1$2***"],
  [/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]+)?/g, "<jwt>"],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>"],
  [/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, "<secret>"], // long keys and tokens
  [/\+?\d[\d\s-]{6,}\d/g, "<number>"], // phone and card numbers
  [/(\)=\()[^)]*\)/g, "$1…)"], // PostgreSQL details: Key (name)=(value)
  [/(:\s*)"[^"]*"/g, '$1"…"'], // a value quoted after a colon: invalid input syntax for type uuid: "…"
];

/** The first line of an error message, without secrets or personal data, at most 300 characters. */
export function scrub(message: string): string {
  let s = (message || "").split("\n")[0].trim();
  for (const [re, to] of MASKS) s = s.replace(re, to);
  return s.slice(0, 300) || "خطأ دون رسالة";
}

/** A request path as a route: no query, ids and numbers as placeholders («/doctors/<id>»), at most 200 characters. */
export function routeOf(path: string): string {
  return (path || "/").split(/[?#]/)[0]
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .split("/").map(x => /^\d+$/.test(x) ? "<n>" : /^[\w-]{20,}$/.test(x) ? "<token>" : x).join("/")
    .slice(0, 200) || "/";
}

/** The group of an event: the same kind, method, route and message (its numbers aside) are one row. */
export function groupHash(kind: "error" | "slow", method: string, route: string, message: string): string {
  return createHash("sha256").update(`${kind}|${method}|${route}|${message.replace(/\d+/g, "#")}`).digest("hex").slice(0, 32);
}

export type ErrorGroup = { hash: string; route: string; method: string; message: string; count: number; reported_count: number };
export type DigestItem = ErrorGroup & { fresh: boolean; added: number };

/** What the owner's daily digest reports: error groups never reported, and reported ones that spiked since. Empty: no digest. */
export function digestItems(groups: ErrorGroup[]): DigestItem[] {
  return groups
    .filter(g => g.reported_count === 0 || (g.count - g.reported_count >= SPIKE_MIN && g.count >= 2 * g.reported_count))
    .map(g => ({ ...g, fresh: g.reported_count === 0, added: g.count - g.reported_count }))
    .sort((a, b) => Number(b.fresh) - Number(a.fresh) || b.added - a.added);
}

const times = (n: number) => n === 1 ? "مرة واحدة" : n === 2 ? "مرتين" : n <= 10 ? `${n} مرات` : `${n} مرة`;

/** The digest: a headline with the count, one line per group (the first few), then the slow routes of the last day. */
export function digestMessage(items: DigestItem[], slowRoutes: number): string {
  const n = items.length;
  const head = n === 1 ? "خطأ في البرنامج يحتاج إلى مراجعة" : n === 2 ? "خطآن في البرنامج يحتاجان إلى مراجعة" : `${n} ${n <= 10 ? "أخطاء" : "خطأً"} في البرنامج تحتاج إلى مراجعة`;
  const lines = items.slice(0, DIGEST_LINES).map(i => `${i.method ? `${i.method} ` : ""}${i.route}: ${i.message} (${i.fresh ? `جديد، ${times(i.added)}` : `تكرر ${times(i.added)} منذ آخر تنبيه`})`);
  if (n > DIGEST_LINES) lines.push(`و${n - DIGEST_LINES} غيرها في صفحة صحة النظام`);
  if (slowRoutes) lines.push(`طلبات بطيئة خلال آخر يوم: ${slowRoutes} ${slowRoutes === 1 ? "مسار" : slowRoutes === 2 ? "مساران" : "مسارات"}`);
  return [head, ...lines].join("\n");
}

export type BackupKind = "backup_daily" | "backup_uploads";
export const BACKUP_LABEL: Record<BackupKind, string> = { backup_daily: "قاعدة البيانات", backup_uploads: "الملفات المرفوعة" };

/**
 * Hours since a backup when it is late, or null when it is fresh. Never reported: late once the monitor has run for
 * BACKUP_MAX_AGE_H (the server scripts report from their first run after this release).
 */
export function backupLate(last: Date | null, monitorSince: Date, now: Date): number | null {
  const ms = now.getTime() - (last ?? monitorSince).getTime();
  return ms > BACKUP_MAX_AGE_H * 36e5 ? Math.floor(ms / 36e5) : null;
}

/** The stale-backup notice: one line per late backup. */
export function backupMessage(late: Array<{ kind: BackupKind; hours: number; never: boolean }>): string {
  return late.map(l => l.never ? `لم تصل أي نسخة احتياطية لـ${BACKUP_LABEL[l.kind]} منذ ${l.hours} ساعة من بدء المراقبة`
    : `آخر نسخة احتياطية لـ${BACKUP_LABEL[l.kind]} قبل ${l.hours} ساعة`).concat("تحقق من مهمة النسخ الاحتياطي اليومية على الخادم").join("\n");
}
