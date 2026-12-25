/**
 * Client: keeps the user's pages on this device so the app works with no connection (see public/sw.js).
 * - every 15 minutes while online: the service worker saves every page in the user's menu and refreshes the data those
 *   pages asked for before;
 * - a page whose data the device has never seen is opened once in a hidden frame, so its data gets saved too
 *   (again after 12 hours, to pick up pages that changed).
 */
const WARM_KEY = "elite_offline_warm_at";
const FRAME_KEY = "elite_offline_framed";
const WARM_EVERY_MS = 15 * 60 * 1000;
const FRAME_EVERY_MS = 12 * 3600 * 1000;
const FRAME_WAIT_MS = 3500;
const READER_KEY = "elite_offline_reader";
const READER_EVERY_MS = 24 * 3600 * 1000;

/** This build's scripts have their own addresses: a new build means the reader has to be saved again. */
function buildMark(): string {
  const s = document.querySelector<HTMLScriptElement>('script[src*="/_next/static/chunks/"]');
  return s ? s.src : "";
}
/** The PDF reader is loaded only when a brochure opens, so no saved page carries it: load it once a day (and after each new build). */
function keepReader() {
  const mark = buildMark();
  try {
    const last = JSON.parse(localStorage.getItem(READER_KEY) || "null") as { mark: string; at: number } | null;
    if (last && last.mark === mark && Date.now() - last.at < READER_EVERY_MS) return;
  } catch { /* storage blocked: load it anyway */ }
  void import("@/components/detailing/pdf").then(m => m.keepPdfReaderOffline()).then(() => {
    try { localStorage.setItem(READER_KEY, JSON.stringify({ mark, at: Date.now() })); } catch { /* storage blocked */ }
  }).catch(() => undefined);
}

function post(message: Record<string, unknown>) {
  navigator.serviceWorker?.ready.then(r => r.active?.postMessage(message)).catch(() => undefined);
}

export function ask<T>(message: Record<string, unknown>, waitMs = 4000): Promise<T | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.serviceWorker) return resolve(null);
    const timer = setTimeout(() => resolve(null), waitMs);
    navigator.serviceWorker.ready.then((r) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = (e) => { clearTimeout(timer); resolve(e.data as T); };
      r.active?.postMessage(message, [ch.port2]);
    }).catch(() => { clearTimeout(timer); resolve(null); });
  });
}

function readFramed(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(FRAME_KEY) || "{}") as Record<string, number>; } catch { return {}; }
}

/** Opens one page in an invisible frame and waits for it to load its data. */
function openHidden(path: string): Promise<void> {
  return new Promise((resolve) => {
    const f = document.createElement("iframe");
    f.setAttribute("aria-hidden", "true"); f.tabIndex = -1; f.title = "";
    f.style.cssText = "position:fixed;left:-20000px;top:0;width:1180px;height:820px;border:0;visibility:hidden;pointer-events:none";
    let done = false;
    const finish = () => { if (done) return; done = true; f.remove(); resolve(); };
    f.onload = () => setTimeout(finish, FRAME_WAIT_MS);
    setTimeout(finish, 20000);
    f.src = path;
    document.body.appendChild(f);
  });
}

let framing = false;
async function frameMissing(paths: string[]) {
  if (framing) return; framing = true;
  try {
    const status = await ask<{ pages: string[]; withData: string[] }>({ type: "offline-status" });
    const framed = readFramed(), now = Date.now();
    for (const path of paths) {
      if (!navigator.onLine || document.hidden) break;
      const fresh = now - (framed[path] || 0) < FRAME_EVERY_MS;
      const bare = path.split("?")[0]; // the worker lists saved pages by path, without the query
      if (fresh && status?.withData.includes(bare)) continue;
      if (fresh && status && status.pages.includes(bare) && framed[path]) continue;
      await openHidden(path);
      framed[path] = Date.now();
      try { localStorage.setItem(FRAME_KEY, JSON.stringify(framed)); } catch { /* storage blocked */ }
    }
  } finally { framing = false; }
}

export function warmOfflinePages(paths: string[]) {
  if (typeof window === "undefined" || window.self !== window.top) return; // a page opened by the warm-up itself
  if (!("serviceWorker" in navigator) || !navigator.onLine) return;
  let due = true;
  try {
    due = Date.now() - Number(localStorage.getItem(WARM_KEY) || 0) >= WARM_EVERY_MS;
    if (due) localStorage.setItem(WARM_KEY, String(Date.now()));
  } catch { /* storage blocked: warm anyway */ }
  if (due) post({ type: "offline-warm", paths });
  // pages whose data is not on the device yet (each has its own 12-hour clock), after the page itself has settled
  setTimeout(() => { if (navigator.serviceWorker.controller) void frameMissing(paths); }, 8000);
  setTimeout(() => { if (navigator.serviceWorker.controller && navigator.onLine) keepReader(); }, 5000);
}

/** The page tells the service worker whose pages it may keep; pages saved for another account are dropped first. */
export function bindOfflineAccount(account: string) {
  return ask<{ account: string }>({ type: "offline-account", account });
}

/**
 * At sign-in and sign-out: the next person on this device must not see the previous one's saved pages. Resolves true once the
 * pages are gone — confirmed by the service worker, or deleted from here when it does not answer.
 */
export async function clearOfflinePages(): Promise<boolean> {
  try { localStorage.removeItem(WARM_KEY); localStorage.removeItem(FRAME_KEY); localStorage.removeItem(READER_KEY); } catch { /* storage blocked */ }
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || !navigator.serviceWorker) return true;
  const answer = await ask<{ cleared: boolean }>({ type: "offline-clear" }, 2000);
  if (answer?.cleared) return true;
  try {
    for (const name of await caches.keys()) if (name.startsWith("elite-pages-")) await caches.delete(name);
    return true;
  } catch { return false; }
}
