import { CHECKIN_FAILED_KEY, CHECKIN_QUEUE_KEY, flushQueue, queuedCheckin, readList, type FailedVisit, type QueuedVisit } from "@/lib/idempotency-queue";

/* Browser side of «تسجيل حضور»: check-ins made without internet wait on the phone and are sent when it is back. */
const read = <T>(key: string) => { try { return readList<T>(localStorage.getItem(key)); } catch { return [] as T[]; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

export const queuedCheckins = () => read<QueuedVisit>(CHECKIN_QUEUE_KEY);
export const failedCheckins = () => read<FailedVisit>(CHECKIN_FAILED_KEY);
export const dropFailedCheckin = (i: number) => write(CHECKIN_FAILED_KEY, failedCheckins().filter((_, j) => j !== i));
export const dropQueuedCheckin = (key: string) => write(CHECKIN_QUEUE_KEY, queuedCheckins().filter(x => x.payload.clientKey !== key));

export function queueCheckin(payload: Parameters<typeof queuedCheckin>[0], at: Date, doctor: string) {
  write(CHECKIN_QUEUE_KEY, [...queuedCheckins(), queuedCheckin(payload, at, doctor)]);
}

export const postCheckin = async (payload: Record<string, unknown>) => {
  const r = await fetch("/api/visits/checkins", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  return { status: r.status, redirected: r.redirected, body: await r.json().catch(() => null) };
};

let running: Promise<{ synced: number; failed: number }> | null = null;
/**
 * Sends the check-ins saved on this phone, oldest first, one round at a time (a call during a round waits for it and reports
 * nothing, so the round is announced once). Run it before sending queued visits so they find their check-in.
 */
export function syncCheckins() {
  if (running) return running.then(() => ({ synced: 0, failed: 0 }));
  return running = (async () => {
    const queue = queuedCheckins();
    if (!queue.length) return { synced: 0, failed: 0 };
    const r = await flushQueue(queue, postCheckin);
    // re-read: a check-in may have been queued while this round was running
    write(CHECKIN_QUEUE_KEY, queuedCheckins().slice(queue.length - r.remaining.length));
    if (r.failed.length) write(CHECKIN_FAILED_KEY, [...failedCheckins(), ...r.failed].slice(-20));
    return { synced: r.synced, failed: r.failed.length };
  })().finally(() => { running = null; });
}
