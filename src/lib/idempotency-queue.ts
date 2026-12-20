/**
 * Offline queues (browser localStorage) for visits and check-ins («تسجيل حضور»). Pure helpers so the rules are testable:
 * - success: saved on the server → drop from the queue
 * - retry: network/server trouble (5xx, 408, 429) → keep in the queue, stop this round
 * - auth: the session expired (401, or the request was redirected to the login page) → keep in the queue, stop this round
 * - account: the session now belongs to another account (409 with code account_mismatch) → keep in the queue, stop this round
 * - quarantine: the server refused this visit (other 4xx) → move to the failed list the rep sees, with the reason
 * Every entry carries the account that saved it (`owner`) and is removed by its own id once the server confirmed it.
 */
export type QueueResponseClass = "success" | "retry" | "quarantine" | "auth" | "account";
export const ACCOUNT_MISMATCH = "account_mismatch";
export const SESSION_MOVED = "هذا الجهاز مسجَّل الآن بحساب آخر — لم يُرسل شيء، وتبقى زياراتك محفوظة حتى تسجّل الدخول بحسابك";

export function classifyOfflineResponse(status: number, redirected = false, body?: unknown): QueueResponseClass {
  if (status === 409 && body && typeof body === "object" && (body as { code?: unknown }).code === ACCOUNT_MISMATCH) return "account";
  if (redirected || status === 401) return "auth";
  if (status >= 200 && status < 300) return "success";
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return "quarantine";
  return "retry";
}

export function ensureIdempotencyKey(payload: Record<string, unknown>, makeKey: () => string): Record<string, unknown> {
  return payload.idempotencyKey ? payload : { ...payload, idempotencyKey: makeKey() };
}

export const QUEUE_KEY = "elite_offline_visits";
export const FAILED_KEY = "elite_offline_failed_visits";
export const CHECKIN_QUEUE_KEY = "elite_offline_checkins";
export const CHECKIN_FAILED_KEY = "elite_offline_failed_checkins";
export const SESSION_EXPIRED = "انتهت الجلسة، سجّل الدخول ثم أعد المحاولة";

/**
 * `doctor` is for display only (the visit list on this device); `at` is when the rep saved it. `owner` is the user id of the
 * account that saved it (`ownerName` for display); entries saved before accounts were recorded have none.
 */
export type QueuedVisit = { payload: Record<string, unknown>; at: string; doctor?: string; owner?: string; ownerName?: string };
export type FailedVisit = QueuedVisit & { status: number; reason: string; failedAt: string };

export const isQueued = (v: unknown): v is QueuedVisit => {
  const x = v as { payload?: unknown; at?: unknown } | null;
  return !!x && typeof x === "object" && !!x.payload && typeof x.payload === "object" && !Array.isArray(x.payload) && typeof x.at === "string";
};
export const isFailed = (v: unknown): v is FailedVisit => isQueued(v) && typeof (v as { reason?: unknown }).reason === "string";
/** The entry's own id: the key the server deduplicates on (visit: idempotencyKey, check-in: clientKey). */
export function itemId(item: QueuedVisit): string {
  const k = item.payload.idempotencyKey ?? item.payload.clientKey;
  return typeof k === "string" && k ? k : `at:${item.at}:${String(item.payload.doctorId ?? "")}`;
}
/** Splits what is on the device by owner: the signed-in account's, ownerless (older builds), and other accounts'. */
export function byOwner<T extends QueuedVisit>(items: T[], account: string | null) {
  return { mine: items.filter(x => !!account && x.owner === account), unknown: items.filter(x => !x.owner), others: items.filter(x => !!x.owner && x.owner !== account) };
}

const owned = (owner?: { id: string; name: string } | null) => owner ? { owner: owner.id, ...(owner.name ? { ownerName: owner.name } : {}) } : {};
/** The visit keeps the time the rep saved it, not the time it reaches the server. */
export function queuedVisit(payload: Record<string, unknown>, at: Date, doctor?: string, owner?: { id: string; name: string } | null): QueuedVisit {
  const iso = at.toISOString();
  return { payload: { ...payload, visitedAt: payload.visitedAt ?? iso }, at: iso, ...(doctor ? { doctor } : {}), ...owned(owner) };
}

/** Readable reason for a refused visit, from the server's JSON body when it has a text error. */
export function rejectionReason(status: number, body: unknown): string {
  if (status === 401) return SESSION_EXPIRED;
  const e = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
  if (typeof e === "string" && e.trim()) return e.trim();
  if (status === 403) return "لا تملك صلاحية تسجيل هذه الزيارة";
  if (status === 404) return "الطبيب غير موجود أو لم يعد متاحًا";
  return "رفض الخادم بيانات الزيارة";
}

/** A check-in keeps the moment the rep tapped, and the phone's key so a re-send is recorded once. */
export function queuedCheckin(payload: { doctorId: string; clientKey: string; lat?: number; lng?: number; accuracy_m?: number }, at: Date, doctor?: string, owner?: { id: string; name: string } | null): QueuedVisit {
  const iso = at.toISOString();
  return { payload: { ...payload, checkedInAt: iso }, at: iso, ...(doctor ? { doctor } : {}), ...owned(owner) };
}

/** `done`: ids the server answered for good (saved or refused) — the only entries to take out of the queue. */
type FlushResult = { remaining: QueuedVisit[]; failed: FailedVisit[]; synced: number; stopped: QueueResponseClass | null; done: string[]; held: number };
type Send = (payload: Record<string, unknown>) => Promise<{ status: number; redirected?: boolean; body?: unknown }>;
/**
 * Asked before each entry: "send"; "skip" (it left the queue meanwhile, e.g. deleted in another tab); "hold" (not yet: a visit
 * whose check-in has not reached the server); "stop" (the session is no longer this account's).
 */
type Proceed = (item: QueuedVisit) => "send" | "skip" | "hold" | "stop";

/**
 * Send queued entries in order. Only real successes count as synced. A refused entry moves to `failed`;
 * a network error, a server error, an expired session or a changed account stops the round and keeps the rest in the queue.
 */
export async function flushQueue(queue: QueuedVisit[], send: Send, now = () => new Date(), prepare = (item: QueuedVisit) => item.payload, proceed: Proceed = () => "send"): Promise<FlushResult> {
  const failed: FailedVisit[] = [], done: string[] = [], keep: QueuedVisit[] = [];
  let synced = 0, held = 0, i = 0, stopped: QueueResponseClass | null = null;
  for (; i < queue.length; i++) {
    const item = queue[i], go = proceed(item);
    if (go === "stop") { stopped = "account"; break; }
    if (go === "skip") continue;
    if (go === "hold") { held++; keep.push(item); continue; }
    let res: { status: number; redirected?: boolean; body?: unknown };
    try { res = await send(prepare(item)); } catch { stopped = "retry"; break; }
    const c = classifyOfflineResponse(res.status, res.redirected, res.body);
    if (c === "success") { synced++; done.push(itemId(item)); continue; }
    if (c === "quarantine") { failed.push({ ...item, status: res.status, reason: rejectionReason(res.status, res.body), failedAt: now().toISOString() }); done.push(itemId(item)); continue; }
    stopped = c; break;
  }
  return { remaining: [...keep, ...queue.slice(i)], failed, synced, stopped, done, held };
}

/** Visits: entries queued before visitedAt was stored still carry the time they were saved in `at`. */
export const visitPayload = (item: QueuedVisit) => item.payload.visitedAt || !item.at ? item.payload : { ...item.payload, visitedAt: item.at };
export const flushVisits = (queue: QueuedVisit[], send: Send, now = () => new Date(), proceed?: Proceed) => flushQueue(queue, send, now, visitPayload, proceed);
