import { clearOfflinePages } from "@/lib/offline-pages";
/** Client: signs out and unbinds this device's phone notifications, so the next person on it does not get them. */
export async function signOut() {
  let sub: PushSubscription | null = null;
  try { sub = (await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription()) ?? null; } catch { /* no service worker */ }
  await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub ? { endpoint: sub.endpoint } : {}) });
  await sub?.unsubscribe().catch(() => false);
  clearOfflinePages();
}
