import { ensureIdempotencyKey, FAILED_KEY, QUEUE_KEY, queuedVisit, visitPayload } from "@/lib/idempotency-queue";
import { currentAccount } from "@/lib/offline-account";
import { makeQueue } from "@/lib/offline-sync";
import { queuedCheckins, syncCheckins } from "@/lib/checkin-sync";

/**
 * Browser side of visits saved without internet (lib/offline-sync). A visit completes a check-in: while that check-in is still
 * on the device the visit waits, so the server links them and the visit takes the arrival time and place.
 */
const q = makeQueue({
  queueKey: QUEUE_KEY, failedKey: FAILED_KEY, url: "/api/visits", idField: "idempotencyKey", prepare: visitPayload,
  before: syncCheckins,
  hold: item => checkinWaiting(String(item.payload.doctorId ?? "")),
});

/** True while a check-in of the signed-in account for this doctor has not reached the server. */
export const checkinWaiting = (doctorId: string) => !!doctorId && queuedCheckins().some(c => c.payload.doctorId === doctorId);

export const visitQueueState = q.state;
export const queuedVisits = () => q.state().mine;
export const failedVisits = () => q.state().failed;
export const retryFailedVisit = q.retryFailed;
export const dropFailedVisit = q.dropFailed;
export const claimUnknownVisit = q.claim;
export const dropUnknownVisit = (key: string) => q.remove(key, "unknown");
export const syncVisits = q.sync;

/** Saves the visit for the signed-in account with the time the rep saved it and its key; the same key replaces, never doubles. */
export function queueVisit(payload: Record<string, unknown>, at: Date, doctor?: string) {
  return q.add(queuedVisit(ensureIdempotencyKey(payload, () => crypto.randomUUID()), at, doctor, currentAccount()));
}
