import { ask, clearOfflinePages } from "@/lib/offline-pages";
import { SIGNOUT_PENDING_KEY, unmarkAccount } from "@/lib/offline-account";

/**
 * Client: signing out on a device several reps share. Two separate things happen and are reported separately:
 * - this device is cleaned first, with or without a connection: sending stops, the saved pages are removed, phone notifications
 *   are unbound. Work not yet sent stays on the device for its owner (lib/offline-sync);
 * - the server session is ended. Only a successful answer counts. When it could not be ended (no connection, server error) the
 *   sign-out stays pending: the app stays closed on this device (public/sw.js) and the request is repeated when the
 *   connection is back.
 */
export type SignOutResult = { /** the server confirmed the session is over */ serverEnded: boolean; /** the saved pages are gone from this device */ localCleared: boolean };
type Pending = { at: string; endpoint?: string };

const readPending = (): Pending | null => { try { const raw = localStorage.getItem(SIGNOUT_PENDING_KEY); return raw ? JSON.parse(raw) as Pending : null; } catch { return null; } };
export const signOutPending = () => !!readPending();
export const SIGNOUT_EVENT = "elite-signout";
const announce = () => { try { window.dispatchEvent(new Event(SIGNOUT_EVENT)); } catch { /* not in a window */ } };
function setPending(endpoint?: string) { try { localStorage.setItem(SIGNOUT_PENDING_KEY, JSON.stringify({ at: new Date().toISOString(), ...(endpoint ? { endpoint } : {}) })); } catch { /* storage blocked: the service worker keeps the state */ } }
function clearPending() { try { localStorage.removeItem(SIGNOUT_PENDING_KEY); } catch { /* storage blocked */ } }

async function endServerSession(endpoint?: string): Promise<boolean> {
  try {
    const r = await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(endpoint ? { endpoint } : {}) });
    return r.ok;
  } catch { return false; }
}

export async function signOut(): Promise<SignOutResult> {
  let sub: PushSubscription | null = null;
  try { sub = (await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription()) ?? null; } catch { /* no service worker */ }
  // this device first
  setPending(sub?.endpoint);
  unmarkAccount();
  await ask({ type: "signout-pending", endpoint: sub?.endpoint ?? null }, 2000);
  const localCleared = await clearOfflinePages();
  // then the server
  const serverEnded = await endServerSession(sub?.endpoint);
  await sub?.unsubscribe().catch(() => false);
  if (serverEnded) { clearPending(); await ask({ type: "signout-done" }, 2000); }
  announce();
  return { serverEnded, localCleared };
}

/** Repeats a pending sign-out. True when nothing is pending any more. */
export async function finishPendingSignOut(): Promise<boolean> {
  const p = readPending();
  if (!p) return true;
  if (!(await endServerSession(p.endpoint))) return false;
  clearPending(); await ask({ type: "signout-done" }, 2000);
  announce();
  return true;
}

/** After a successful sign-in: the device belongs to the new session; the previous one's pending sign-out and pages are dropped. */
export function signedIn(): Promise<boolean> {
  clearPending(); unmarkAccount();
  return (async () => { await ask({ type: "signed-in" }, 2000); return clearOfflinePages(); })();
}
