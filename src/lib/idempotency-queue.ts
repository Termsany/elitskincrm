/**
 * Offline queues (browser localStorage) for visits and check-ins («تسجيل حضور»). Pure helpers so the rules are testable:
 * - success: saved on the server → drop from the queue
 * - retry: network/server trouble (5xx, 408, 429) → keep in the queue, stop this round
 * - auth: the session expired (401, or the request was redirected to the login page) → keep in the queue, stop this round
 * - quarantine: the server refused this visit (other 4xx) → move to the failed list the rep sees, with the reason
 */
type QueueResponseClass = "success" | "retry" | "quarantine" | "auth";

export function classifyOfflineResponse(status: number, redirected = false): QueueResponseClass {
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

/** `doctor` is for display only (the visit list on this device); `at` is when the rep saved it. */
export type QueuedVisit = { payload: Record<string, unknown>; at: string; doctor?: string };
export type FailedVisit = QueuedVisit & { status: number; reason: string; failedAt: string };

/** The visit keeps the time the rep saved it, not the time it reaches the server. */
export function queuedVisit(payload: Record<string, unknown>, at: Date, doctor?: string): QueuedVisit {
  const iso = at.toISOString();
  return { payload: { ...payload, visitedAt: payload.visitedAt ?? iso }, at: iso, ...(doctor ? { doctor } : {}) };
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

/** Read a JSON array from storage; anything unreadable counts as empty. */
export function readList<T>(raw: string | null): T[] {
  try { const v = JSON.parse(raw || "[]"); return Array.isArray(v) ? v as T[] : []; } catch { return []; }
}

/** A check-in keeps the moment the rep tapped, and the phone's key so a re-send is recorded once. */
export function queuedCheckin(payload: { doctorId: string; clientKey: string; lat?: number; lng?: number; accuracy_m?: number }, at: Date, doctor?: string): QueuedVisit {
  const iso = at.toISOString();
  return { payload: { ...payload, checkedInAt: iso }, at: iso, ...(doctor ? { doctor } : {}) };
}

type FlushResult = { remaining: QueuedVisit[]; failed: FailedVisit[]; synced: number; stopped: QueueResponseClass | null };
type Send = (payload: Record<string, unknown>) => Promise<{ status: number; redirected?: boolean; body?: unknown }>;

/**
 * Send queued entries in order. Only real successes count as synced. A refused entry moves to `failed`;
 * a network error, a server error or an expired session stops the round and keeps the rest in the queue.
 */
export async function flushQueue(queue: QueuedVisit[], send: Send, now = () => new Date(), prepare = (item: QueuedVisit) => item.payload): Promise<FlushResult> {
  const failed: FailedVisit[] = [];
  let synced = 0, i = 0, stopped: QueueResponseClass | null = null;
  for (; i < queue.length; i++) {
    const item = queue[i];
    let res: { status: number; redirected?: boolean; body?: unknown };
    try { res = await send(prepare(item)); } catch { stopped = "retry"; break; }
    const c = classifyOfflineResponse(res.status, res.redirected);
    if (c === "success") { synced++; continue; }
    if (c === "quarantine") { failed.push({ ...item, status: res.status, reason: rejectionReason(res.status, res.body), failedAt: now().toISOString() }); continue; }
    stopped = c; break;
  }
  return { remaining: queue.slice(i), failed, synced, stopped };
}

/** Visits: entries queued before visitedAt was stored still carry the time they were saved in `at`. */
export const flushVisits = (queue: QueuedVisit[], send: Send, now = () => new Date()) =>
  flushQueue(queue, send, now, item => item.payload.visitedAt || !item.at ? item.payload : { ...item.payload, visitedAt: item.at });
