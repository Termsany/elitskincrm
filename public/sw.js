const CACHE = "elite-product-detailing-v1";
const OFFLINE_PAGE = "/products";
/** The signed-in user's pages kept on the device so the app opens with no connection. Cleared at sign-in and sign-out. */
const PAGES = "elite-pages-v1";
const OFFLINE_PATHS = ["/", "/admin", "/visits/new"];
/** The data those pages load after they open (rep home, check-ins, the doctors picker): kept with the pages. */
const OFFLINE_APIS = ["/api/my/home", "/api/visits/checkins", "/api/doctors"];
const WARM_DATA = { "/": ["/api/my/home", "/api/visits/checkins", "/api/doctors?limit=2000"] };
const SLOW_NETWORK_MS = 6000;
const STATIC_KEEP_MS = 14 * 24 * 3600 * 1000;
self.addEventListener("install", (event) => { event.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()); });

function stamped(body, contentType) {
  return new Response(body, { status: 200, headers: { "content-type": contentType, "x-es-saved-at": new Date().toISOString() } });
}
/** Stored without the server's cookies and Vary headers: one copy per path, whatever the query string. */
async function storePage(path, response) {
  const cache = await caches.open(PAGES);
  await cache.put(path, stamped(await response.blob(), response.headers.get("content-type") || "text/html; charset=utf-8"));
}
async function storeStatic(cache, url) {
  if (await cache.match(url)) return;
  const response = await fetch(url).catch(() => null);
  if (response && response.ok) await cache.put(url, stamped(await response.blob(), response.headers.get("content-type") || "application/octet-stream"));
}
const savableData = (response) => response.ok && !response.redirected && response.type === "basic";
const dataKey = (url) => url.pathname + url.search;
/** Network first; the copy saved on this device when there is no connection. */
async function offlineData(request, key) {
  try {
    const response = await fetch(request);
    if (savableData(response)) await storePage(key, response.clone()).catch(() => undefined);
    return response;
  } catch (e) {
    const cached = await (await caches.open(PAGES)).match(key);
    if (cached) return cached;
    throw e;
  }
}
const savable = (response) => response.ok && !response.redirected && response.type === "basic" && (response.headers.get("content-type") || "").includes("text/html");
const staticUrls = (html) => [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || [])];

function offlineResponse() {
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>لا يوجد اتصال</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;background:#f6f7f9;color:#14181f;margin:0;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
@media (prefers-color-scheme:dark){body{background:#0f1216;color:#e8ebf0}.c{background:#1a1f26!important}}
.c{background:#fff;border-radius:20px;padding:24px;max-width:360px;text-align:center}a{display:block;margin-top:12px;padding:12px;border-radius:14px;background:#0f766e;color:#fff;text-decoration:none;font-weight:600}</style></head>
<body><div class="c"><h1 style="font-size:18px;margin:0 0 8px">لا يوجد اتصال بالإنترنت</h1><p style="margin:0;font-size:14px;line-height:1.7">هذه الصفحة لم تُحفظ على الجهاز بعد. يمكنك تسجيل الزيارة والحضور الآن، وتُرسل تلقائيًا عند عودة الاتصال.</p>
<a href="/visits/new">تسجيل زيارة</a><a href="/" style="background:transparent;color:inherit;border:1px solid #c9ced6">الرئيسية</a></div></body></html>`;
  return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
}

/** Network first; a saved copy when there is no connection, or when the network is too slow to wait for. */
async function offlinePage(request, path) {
  const network = fetch(request).then(async (response) => {
    if (savable(response)) await storePage(path, response.clone()).catch(() => undefined);
    return response;
  });
  const cached = await (await caches.open(PAGES)).match(path);
  if (!cached) return network.catch(() => offlineResponse());
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(() => resolve(cached), SLOW_NETWORK_MS); });
  return Promise.race([network.catch(() => cached), slow]).finally(() => clearTimeout(timer));
}

/** Saves the user's offline pages and every script and style they load, then drops old builds' files. */
async function warm(paths) {
  const statics = await caches.open(CACHE);
  for (const path of paths) {
    if (!OFFLINE_PATHS.includes(path)) continue;
    const response = await fetch(path, { credentials: "same-origin", redirect: "follow" }).catch(() => null);
    if (!response || !savable(response)) continue;
    const html = await response.clone().text();
    await storePage(path, response);
    for (const url of staticUrls(html)) await storeStatic(statics, url);
    for (const url of WARM_DATA[path] || []) {
      const data = await fetch(url, { credentials: "same-origin" }).catch(() => null);
      if (data && savableData(data)) await storePage(url, data).catch(() => undefined);
    }
  }
  const pages = await caches.open(PAGES);
  const used = new Set();
  for (const key of await pages.keys()) {
    if (new URL(key.url).pathname.startsWith("/api/")) continue;
    const page = await pages.match(key);
    if (page) for (const url of staticUrls(await page.text())) used.add(new URL(url, self.location.origin).href);
  }
  for (const key of await statics.keys()) {
    const url = new URL(key.url);
    if (!url.pathname.startsWith("/_next/static/") || used.has(url.href)) continue;
    const entry = await statics.match(key);
    const savedAt = Date.parse((entry && entry.headers.get("x-es-saved-at")) || "") || 0;
    if (Date.now() - savedAt > STATIC_KEEP_MS) await statics.delete(key);
  }
}
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "offline-warm" && Array.isArray(data.paths)) event.waitUntil(warm(data.paths));
  if (data.type === "offline-clear") event.waitUntil(caches.delete(PAGES));
});
function isProductAsset(url) {
  return url.pathname === "/products" || url.pathname === "/api/products" || url.pathname.startsWith("/api/products/");
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (OFFLINE_APIS.includes(url.pathname)) { event.respondWith(offlineData(request, dataKey(url))); return; }
  if (request.mode === "navigate") {
    if (OFFLINE_PATHS.includes(url.pathname)) event.respondWith(offlinePage(request, url.pathname));
    else if (!isProductAsset(url)) event.respondWith(fetch(request).catch(() => offlineResponse()));
    if (!isProductAsset(url)) return;
  }
  if (isProductAsset(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        const cached = await cache.match(request);
        return cached || (url.pathname === OFFLINE_PAGE ? new Response("المنتجات غير متاحة بدون إنترنت بعد. افتحها مرة واحدة أثناء الاتصال.", {status: 503, headers: {"content-type": "text/plain; charset=utf-8"}}) : new Response("غير متاح بدون إنترنت", {status: 503}));
      }
    })());
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/brand/") || url.pathname.startsWith("/icons/")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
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
