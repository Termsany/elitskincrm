const CACHE = "elite-product-detailing-v1";
/**
 * The signed-in user's pages and their data, kept on the device so the app opens with no connection.
 * The cache belongs to one account at a time (STATE.account, told by the page): it is emptied when the account changes, at
 * sign-in and at sign-out, and nothing is saved while no account is known. An answer that was still on its way when the cache
 * was emptied is not saved afterwards (`epoch`).
 */
const PAGES = "elite-pages-v3";
const OLD_PAGES = ["elite-pages-v1", "elite-pages-v2"];
/** Outlives the pages cache: whose pages may be kept, and whether a sign-out is still waiting for the server. */
const META = "elite-meta-v1";
const STATE = "/__es/state";
/** Which data each page asked for (page path → API urls), so a refresh can fetch it again without opening the page. */
const API_MAP = "/__es/api-map";
/** Never saved: the session itself, and answers that change something or must be live. */
const NEVER_PAGE = /^\/(login|logout|reset|forgot|accounts)(\/|$)/;
const NEVER_API = /^\/api\/(auth|push|health|logout|login|cron|internal)(\/|$)/;
/** Not needed without a connection, so never kept on the device: user accounts, password resets, exports, signed and private files. */
const NEVER_KEEP = /^\/api\/(admin\/users|admin\/password-resets|account|exports|verify|custody\/files|library\/(file|sign|sign-requests))(\/|$)/;
const SLOW_NETWORK_MS = 6000;
const STATIC_KEEP_MS = 14 * 24 * 3600 * 1000;
const STATIC_RESTAMP_MS = 5 * 24 * 3600 * 1000;
self.addEventListener("install", (event) => { event.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => { for (const name of OLD_PAGES) await caches.delete(name); await self.clients.claim(); })());
});

let state = null;
let epoch = 0;
async function loadState() {
  if (state) return state;
  let saved = null;
  try { const entry = await (await caches.open(META)).match(STATE); saved = entry ? await entry.json() : null; } catch { saved = null; }
  if (!state) state = { account: null, pending: false, endpoint: null, ...(saved || {}) };
  return state;
}
async function saveState(next) {
  state = next;
  await (await caches.open(META)).put(STATE, new Response(JSON.stringify(next), { headers: { "content-type": "application/json" } }));
}
async function clearPages() {
  epoch++;
  servedSaved.clear();
  await caches.delete(PAGES);
}
/** True when an answer requested at `at` may still be kept: same cache generation, a known account, no pending sign-out. */
async function mayKeep(at) {
  const s = await loadState();
  return at === epoch && !!s.account && !s.pending;
}

function stamped(body, contentType) {
  return new Response(body, { status: 200, headers: { "content-type": contentType, "x-es-saved-at": new Date().toISOString() } });
}
/** Stored without the server's cookies and Vary headers. */
async function store(key, response, at) {
  const copy = stamped(await response.blob(), response.headers.get("content-type") || "text/html; charset=utf-8");
  if (!(await mayKeep(at))) return;
  const cache = await caches.open(PAGES);
  if (at !== epoch) return;
  await cache.put(key, copy);
}
async function storeStatic(cache, url) {
  if (await cache.match(url)) return;
  const response = await fetch(url).catch(() => null);
  if (response && response.ok) await cache.put(url, stamped(await response.blob(), response.headers.get("content-type") || "application/octet-stream"));
}
const okBasic = (response) => response.ok && !response.redirected && response.type === "basic";
const isHtml = (response) => (response.headers.get("content-type") || "").includes("text/html");
const isJson = (response) => (response.headers.get("content-type") || "").includes("application/json");
const staticUrls = (html) => [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || [])];
const keyOf = (url) => url.pathname + url.search;

/** Pages answered from the device (window id → when that copy was saved): the bar at the top of the app shows it. */
const servedSaved = new Map();
function fromSaved(saved, clientId) {
  if (clientId) { servedSaved.set(clientId, saved.headers.get("x-es-saved-at") || ""); if (servedSaved.size > 50) servedSaved.delete(servedSaved.keys().next().value); }
  return saved;
}
async function savedPage(url) {
  const cache = await caches.open(PAGES);
  return (await cache.match(keyOf(url))) || (await cache.match(url.pathname));
}

function offlineResponse() {
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>لا يوجد اتصال</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;background:#f6f7f9;color:#14181f;margin:0;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
.c{background:#fff;border-radius:20px;padding:24px;max-width:360px;text-align:center}a{display:block;margin-top:12px;padding:12px;border-radius:14px;background:#0f766e;color:#fff;text-decoration:none;font-weight:600}</style></head>
<body><div class="c"><h1 style="font-size:18px;margin:0 0 8px">لا يوجد اتصال بالإنترنت</h1><p style="margin:0;font-size:14px;line-height:1.7">هذه الصفحة لم تُحفظ على الجهاز بعد. افتحها مرة واحدة أثناء الاتصال لتعمل بدونه. يمكنك تسجيل الزيارة والحضور الآن، وتُرسل تلقائيًا عند عودة الاتصال.</p>
<a href="/visits/new">تسجيل زيارة</a><a href="/" style="background:transparent;color:inherit;border:1px solid #c9ced6">الرئيسية</a></div></body></html>`;
  return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
}

/** Network first; the saved copy when there is no connection, or when the network is too slow to wait for. */
async function page(request, url, clientId) {
  const at = epoch;
  const network = fetch(request).then(async (response) => {
    if (okBasic(response) && isHtml(response)) {
      const copy = await response.clone().blob();
      const type = response.headers.get("content-type") || "text/html; charset=utf-8";
      await store(keyOf(url), new Response(copy, { headers: { "content-type": type } }), at).catch(() => undefined);
      if (url.search) await store(url.pathname, new Response(copy, { headers: { "content-type": type } }), at).catch(() => undefined);
    }
    return response;
  });
  const saved = await savedPage(url);
  if (!saved) return network.catch(() => offlineResponse());
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(() => resolve("slow"), SLOW_NETWORK_MS); });
  try {
    const first = await Promise.race([network, slow]);
    if (first !== "slow") return first;
  } catch { /* no connection */ } finally { clearTimeout(timer); }
  return fromSaved(saved, clientId);
}

async function readMap() {
  const entry = await (await caches.open(PAGES)).match(API_MAP);
  try { return entry ? await entry.json() : {}; } catch { return {}; }
}
let mapWrite = Promise.resolve();
function remember(pagePath, apiKey, at) {
  mapWrite = mapWrite.then(async () => {
    if (!(await mayKeep(at))) return;
    const map = await readMap();
    const list = map[pagePath] || [];
    if (list.includes(apiKey)) return;
    map[pagePath] = [...list, apiKey].slice(-40);
    if (at !== epoch) return;
    await (await caches.open(PAGES)).put(API_MAP, new Response(JSON.stringify(map), { headers: { "content-type": "application/json" } }));
  }).catch(() => undefined);
  return mapWrite;
}
/** Network first; the saved answer when there is no connection, or when the network is too slow to wait for. */
async function data(event, request, url) {
  const at = epoch;
  const network = fetch(request).then(async (response) => {
    if (okBasic(response) && isJson(response)) {
      await store(keyOf(url), response.clone(), at).catch(() => undefined);
      const from = request.referrer ? new URL(request.referrer) : null;
      if (from && from.origin === self.location.origin && !from.pathname.startsWith("/api/")) event.waitUntil(remember(from.pathname, keyOf(url), at));
    }
    return response;
  });
  const saved = await (await caches.open(PAGES)).match(keyOf(url));
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(() => resolve("slow"), saved ? SLOW_NETWORK_MS : 60000); });
  try {
    const first = await Promise.race([network, slow]);
    if (first !== "slow") return first;
  } catch { /* no connection */ } finally { clearTimeout(timer); }
  if (saved) return saved;
  try { return await network; } catch { /* still nothing */ }
  return new Response(JSON.stringify({ error: "لا يوجد اتصال بالإنترنت، وهذه البيانات لم تُحفظ على الجهاز بعد", offline: true }), { status: 503, headers: { "content-type": "application/json; charset=utf-8" } });
}

/** Saves the user's pages, every script and style they load, and the data each page asked for; then drops old builds' files. */
let warming = null;
async function warm(paths) {
  const at = epoch;
  if (!(await mayKeep(at))) return;
  const statics = await caches.open(CACHE);
  const map = await readMap();
  for (const path of paths) {
    if (typeof path !== "string" || !path.startsWith("/") || NEVER_PAGE.test(path)) continue;
    const response = await fetch(path, { credentials: "same-origin", redirect: "follow" }).catch(() => null);
    if (!response || !okBasic(response) || !isHtml(response)) continue;
    if (at !== epoch) return; // the device was cleared meanwhile: this page belongs to the previous session
    const html = await response.clone().text();
    await store(path, response, at).catch(() => undefined);
    for (const url of staticUrls(html)) await storeStatic(statics, url);
    for (const key of map[path.split("?")[0]] || []) { // the map is kept by page path, without the query
      const answer = await fetch(key, { credentials: "same-origin" }).catch(() => null);
      if (answer && okBasic(answer) && isJson(answer) && !NEVER_KEEP.test(new URL(key, self.location.origin).pathname)) await store(key, answer, at).catch(() => undefined);
    }
  }
  if (at !== epoch) return;
  await warmProducts(at).catch(() => undefined);
  if (at !== epoch) return;
  const pages = await caches.open(PAGES);
  const used = new Set();
  for (const key of await pages.keys()) {
    const p = new URL(key.url).pathname;
    if (p.startsWith("/api/") || p.startsWith("/__es/")) continue;
    const saved = await pages.match(key);
    if (saved) for (const url of staticUrls(await saved.text())) used.add(new URL(url, self.location.origin).href);
  }
  for (const key of await statics.keys()) {
    const url = new URL(key.url);
    if (!url.pathname.startsWith("/_next/static/") || used.has(url.href)) continue;
    const entry = await statics.match(key);
    const savedAt = Date.parse((entry && entry.headers.get("x-es-saved-at")) || "") || 0;
    if (Date.now() - savedAt > STATIC_KEEP_MS) await statics.delete(key);
  }
}
/**
 * The rep's products for the detailing screen: the catalog, every brochure and every product image, kept on the device
 * without the rep asking. A file is downloaded again only when the catalog says it changed; files of products that are
 * no longer in the catalog are dropped.
 */
const PRODUCT_VERSIONS = "/__es/product-versions";
async function warmProducts(at) {
  const answer = await fetch("/api/products/catalog", { credentials: "same-origin", cache: "no-store" }).catch(() => null);
  if (!answer || !okBasic(answer) || !isJson(answer)) return;
  let products;
  try { products = (await answer.clone().json()).products; } catch { return; }
  if (!Array.isArray(products)) return;
  await store("/api/products/catalog", answer, at).catch(() => undefined);
  if (at !== epoch) return;
  const cache = await caches.open(CACHE);
  const before = await cache.match(PRODUCT_VERSIONS);
  let versions = {};
  try { versions = before ? await before.json() : {}; } catch { versions = {}; }
  const wanted = {};
  for (const p of products) {
    if (!p || typeof p.id !== "string") continue;
    for (const b of Array.isArray(p.brochures) ? p.brochures : []) if (b && typeof b.id === "string") wanted[`/api/products/brochures/${b.id}`] = String(b.updated_at || "");
    if (p.image_available) wanted[`/api/products/${p.id}/image`] = String(p.content_updated_at || "");
  }
  const kept = {};
  for (const [url, version] of Object.entries(wanted)) {
    if (versions[url] === version && (await cache.match(url, { ignoreVary: true }))) { kept[url] = version; continue; }
    const file = await fetch(url, { credentials: "same-origin", cache: "no-store" }).catch(() => null);
    if (!file || !okBasic(file)) { if (versions[url] !== undefined && (await cache.match(url, { ignoreVary: true }))) kept[url] = versions[url]; continue; }
    try { await cache.put(url, stamped(await file.blob(), file.headers.get("content-type") || "application/octet-stream")); kept[url] = version; } catch { /* device storage full: the next run tries again */ }
  }
  for (const key of await cache.keys()) {
    const u = new URL(key.url);
    if (u.search || !/^\/api\/products\/(brochures\/[^/]+|[^/]+\/image)$/.test(u.pathname)) continue;
    if (!(u.pathname in wanted)) await cache.delete(key);
  }
  await cache.put(PRODUCT_VERSIONS, new Response(JSON.stringify(kept), { headers: { "content-type": "application/json" } }));
}
/** The sign-out page shown while the server has not confirmed the end of the session: nothing of the app opens before that. */
function signOutPendingResponse() {
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>لم يكتمل تسجيل الخروج</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;background:#f6f7f9;color:#14181f;margin:0;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
.c{background:#fff;border-radius:20px;padding:24px;max-width:380px;text-align:center}a{display:block;margin-top:14px;padding:12px;border-radius:14px;background:#0f766e;color:#fff;text-decoration:none;font-weight:600}</style></head>
<body><div class="c"><h1 style="font-size:18px;margin:0 0 8px">لم يكتمل تسجيل الخروج</h1><p style="margin:0;font-size:14px;line-height:1.8">سُجّل الخروج على هذا الجهاز ومُسحت الصفحات المحفوظة، لكن تعذر إبلاغ الخادم لعدم وجود اتصال. سيكتمل تسجيل الخروج تلقائيًا عند عودة الاتصال، ولا يُفتح التطبيق على هذا الجهاز قبل ذلك. الزيارات والحضور غير المرسلة تبقى محفوظة لصاحبها.</p>
<a href="/login">إعادة المحاولة</a></div></body></html>`;
  return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
}
/** Ends the server session the rep already left on this device. True when the server confirmed it. */
async function finishSignOut() {
  const s = await loadState();
  try {
    const r = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(s.endpoint ? { endpoint: s.endpoint } : {}) });
    if (!r.ok) return false;
  } catch { return false; }
  if (state.pending) await saveState({ ...state, pending: false, endpoint: null });
  return true;
}

/** Changes to the account and the sign-out state run one after the other, and a warm-up waits for them. */
let control = Promise.resolve();
function inOrder(event, work) {
  const port = event.ports && event.ports[0];
  control = control.then(work).then((answer) => { if (port) port.postMessage(answer); }).catch(() => { if (port) port.postMessage(null); });
  event.waitUntil(control);
}
self.addEventListener("message", (event) => {
  const msg = event.data || {};
  if (msg.type === "offline-warm" && Array.isArray(msg.paths)) {
    warming = (warming || Promise.resolve()).then(() => control).then(() => warm(msg.paths)).catch(() => undefined).finally(() => { warming = null; });
    event.waitUntil(warming);
  }
  if (msg.type === "offline-account" && typeof msg.account === "string" && msg.account) inOrder(event, async () => {
    const s = await loadState();
    if (s.account !== msg.account) { await clearPages(); await saveState({ ...s, account: msg.account }); }
    return { account: msg.account };
  });
  if (msg.type === "offline-clear") inOrder(event, async () => {
    await clearPages(); await saveState({ ...(await loadState()), account: null });
    return { cleared: true };
  });
  if (msg.type === "signout-pending") inOrder(event, async () => {
    await clearPages(); await saveState({ account: null, pending: true, endpoint: typeof msg.endpoint === "string" ? msg.endpoint : null });
    return { pending: true };
  });
  // signed-in: a new session owns the device; the old one's logout must not be sent any more (it would end the new session)
  if (msg.type === "signout-done" || msg.type === "signed-in") inOrder(event, async () => {
    if (msg.type === "signed-in") await clearPages();
    await saveState({ ...(await loadState()), pending: false, endpoint: null, ...(msg.type === "signed-in" ? { account: null } : {}) });
    return { pending: false };
  });
  if (msg.type === "offline-served" && event.ports && event.ports[0]) event.ports[0].postMessage({ savedAt: (event.source && servedSaved.get(event.source.id)) || null });
  if (msg.type === "offline-status" && event.ports && event.ports[0]) {
    event.waitUntil((async () => {
      const keys = await (await caches.open(PAGES)).keys();
      const saved = keys.map((k) => new URL(k.url).pathname).filter((p) => !p.startsWith("/api/") && !p.startsWith("/__es/"));
      const map = await readMap();
      event.ports[0].postMessage({ pages: [...new Set(saved)], withData: Object.keys(map) });
    })());
  }
});
/** Product brochures and files (not JSON): kept as they are, for the detailing screen. */
function isProductAsset(url) {
  return url.pathname === "/api/products" || url.pathname.startsWith("/api/products/");
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isProductAsset(url) && request.mode !== "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE), at = epoch;
      try {
        const response = await fetch(request);
        // brochures and images are the same for everyone; a JSON answer is the user's own and follows the account
        if (okBasic(response) && isJson(response)) await store(keyOf(url), response.clone(), at).catch(() => undefined);
        else if (okBasic(response)) await cache.put(request, response.clone());
        return response;
      } catch {
        const cached = (await cache.match(request, { ignoreVary: true })) || (await (await caches.open(PAGES)).match(keyOf(url)));
        return cached || new Response("غير متاح بدون إنترنت", {status: 503});
      }
    })());
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      // a sign-out the server has not confirmed: finish it before anything of the app opens on this device
      if ((await loadState()).pending) return (await finishSignOut()) ? Response.redirect(new URL("/login", self.location.origin).href, 302) : signOutPendingResponse();
      if (NEVER_PAGE.test(url.pathname)) return fetch(request);
      return page(request, url, event.resultingClientId);
    })());
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    if (NEVER_API.test(url.pathname) || NEVER_KEEP.test(url.pathname) || request.headers.get("range")) return;
    event.respondWith(data(event, request, url));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/brand/") || url.pathname.startsWith("/icons/") || url.pathname.startsWith("/fonts/") || url.pathname === "/pdf.worker.min.mjs") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      if (cached) {
        // a file still in use is not an old build's leftover: keep its date fresh so the clean-up leaves it (scripts loaded on demand are in no saved page)
        const savedAt = Date.parse(cached.headers.get("x-es-saved-at") || "") || 0;
        if (Date.now() - savedAt > STATIC_RESTAMP_MS) event.waitUntil(cached.clone().blob().then((body) => cache.put(request, stamped(body, cached.headers.get("content-type") || "application/octet-stream"))).catch(() => undefined));
        return cached;
      }
      const response = await fetch(request);
      if (response.ok) await cache.put(request, stamped(await response.clone().blob(), response.headers.get("content-type") || "application/octet-stream"));
      return response;
    })());
  }
});

/** Same-origin path only; anything else opens the home page. */
function safePath(raw) {
  try {
    const url = new URL(typeof raw === "string" && raw ? raw : "/", self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search + url.hash : "/";
  } catch { return "/"; }
}
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : "" }; }
  const title = typeof data.title === "string" && data.title ? data.title : "eliteSkin";
  const tag = typeof data.tag === "string" && data.tag ? data.tag : undefined;
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === "string" ? data.body : "",
    icon: "/icons/icon-192.png",
    dir: "rtl",
    lang: "ar",
    tag,
    renotify: !!tag,
    data: { url: safePath(data.url), id: typeof data.id === "string" ? data.id : null },
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = new URL(safePath(data.url), self.location.origin).href;
  event.waitUntil((async () => {
    // opening it from the phone counts as reading it in the bell
    if (data.id) await fetch("/api/notifications", { method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: data.id }) }).catch(() => null);
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      try { await client.focus(); } catch { /* not focusable */ }
      if ("navigate" in client) { try { await client.navigate(target); return; } catch { /* uncontrolled tab */ } }
    }
    await self.clients.openWindow(target);
  })());
});

function keyBytes(base64url) {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
/** The push service rotated or expired the subscription: subscribe again and tell the server which one it replaces. */
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    const old = event.oldSubscription || null;
    let sub = event.newSubscription || null;
    if (!sub) {
      const r = await fetch("/api/push/key", { credentials: "same-origin" }).catch(() => null);
      if (!r || !r.ok) return;
      const { publicKey } = await r.json();
      sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    }
    await fetch("/api/push/subscribe", {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...sub.toJSON(), ...(old && old.endpoint !== sub.endpoint ? { replaces: old.endpoint } : {}) }),
    }).catch(() => null);
  })());
});
