const CACHE = "elite-product-detailing-v1";
const OFFLINE_PAGE = "/products";
self.addEventListener("install", (event) => { event.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()); });
function isProductAsset(url) {
  return url.pathname === "/products" || url.pathname === "/api/products" || url.pathname.startsWith("/api/products/");
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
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
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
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
