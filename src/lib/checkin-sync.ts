import { CHECKIN_FAILED_KEY, CHECKIN_QUEUE_KEY, queuedCheckin } from "@/lib/idempotency-queue";
import { currentAccount } from "@/lib/offline-account";
import { makeQueue } from "@/lib/offline-sync";

/**
 * Browser side of «تسجيل حضور»: check-ins made without internet wait on the device and are sent when it is back, by the account
 * that made them (lib/offline-sync). Saving reports whether it worked: the card says «حُفظ» only then.
 */
const q = makeQueue({ queueKey: CHECKIN_QUEUE_KEY, failedKey: CHECKIN_FAILED_KEY, url: "/api/visits/checkins", idField: "clientKey" });

export const checkinQueueState = q.state;
/** The signed-in account's check-ins still on this device. */
export const queuedCheckins = () => q.state().mine;
export const failedCheckins = () => q.state().failed;
export const dropFailedCheckin = q.dropFailed;
export const dropQueuedCheckin = (key: string) => q.remove(key, "mine");
export const claimUnknownCheckin = q.claim;
export const dropUnknownCheckin = (key: string) => q.remove(key, "unknown");

/** Keeps the moment the rep tapped and the phone's key; a retry with the same key replaces, never doubles. */
export function queueCheckin(payload: Parameters<typeof queuedCheckin>[0], at: Date, doctor: string) {
  return q.add(queuedCheckin(payload, at, doctor, currentAccount()));
}

export const postCheckin = async (payload: Record<string, unknown>) => {
  const me = currentAccount()?.id;
  const r = await fetch("/api/visits/checkins", { method: "POST", headers: { "content-type": "application/json", ...(me ? { "x-es-account": me } : {}) }, body: JSON.stringify(payload) });
  return { status: r.status, redirected: r.redirected, body: await r.json().catch(() => null) };
};

/** Sends the check-ins saved on this device, oldest first. Visits run it before their own round so each finds its check-in. */
export const syncCheckins = q.sync;
