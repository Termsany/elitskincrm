/** Client: tells the service worker which pages to keep on this device (see public/sw.js), at most every 15 minutes. */
const WARM_KEY = "elite_offline_warm_at";
const WARM_EVERY_MS = 15 * 60 * 1000;

function post(message: Record<string, unknown>) {
  navigator.serviceWorker?.ready.then(r => r.active?.postMessage(message)).catch(() => undefined);
}

export function warmOfflinePages(paths: string[]) {
  if (!("serviceWorker" in navigator) || !navigator.onLine) return;
  try {
    if (Date.now() - Number(localStorage.getItem(WARM_KEY) || 0) < WARM_EVERY_MS) return;
    localStorage.setItem(WARM_KEY, String(Date.now()));
  } catch { /* storage blocked: warm anyway */ }
  post({ type: "offline-warm", paths });
}

/** At sign-in and sign-out: the next person on this device must not see the previous one's saved pages. */
export function clearOfflinePages() {
  try { localStorage.removeItem(WARM_KEY); } catch { /* storage blocked */ }
  if ("serviceWorker" in navigator) post({ type: "offline-clear" });
}
