import { describe, expect, it } from "vitest";
import { loadServiceWorker } from "./helpers/sw-harness";
import { gate } from "./helpers/browser-fakes";

/** Items 2 and 4, service-worker side: saved pages belong to one account, and a pending sign-out closes the app on this device. */
const pagesSaved = (sw: ReturnType<typeof loadServiceWorker>) => sw.saved().filter(k => !k.includes("/__es/") && !k.startsWith("elite-product"));

describe("saved pages are bound to the account", () => {
  it("another account takes the device without a clean sign-out: the previous account's pages are not served offline", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "offline-account", account: "rep-a" });
    sw.network(p => p.startsWith("/api/") ? sw.json({ plan: ["طبيب أ"] }) : sw.html("يوم المندوب أ"));
    await sw.dispatchFetch("/", { navigate: true });
    await sw.dispatchFetch("/api/my/home", { referrer: "/" });
    sw.offline();
    expect(await (await sw.dispatchFetch("/", { navigate: true }))!.text()).toContain("يوم المندوب أ"); // A, offline: his own copy
    await sw.message({ type: "offline-account", account: "rep-b" });
    const page = await sw.dispatchFetch("/", { navigate: true });
    expect(await page!.text()).not.toContain("يوم المندوب أ");
    expect(page!.status).toBe(503);
    expect((await sw.dispatchFetch("/api/my/home", { referrer: "/" }))!.status).toBe(503);
    expect(pagesSaved(sw)).toEqual([]);
  });
  it("a page still loading when the device is cleared is not saved afterwards (warm-up in flight)", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "offline-account", account: "rep-a" });
    const slow = gate();
    sw.network(async () => { await slow.wait; return sw.html("صفحة المندوب أ"); });
    const warming = sw.message({ type: "offline-warm", paths: ["/visits"] });
    await new Promise(r => setTimeout(r, 5));
    expect(await sw.message({ type: "offline-clear" })).toEqual({ cleared: true });
    slow.open(); await warming;
    expect(pagesSaved(sw)).toEqual([]);
  });
  it("an answer that arrives after the clear is not saved either (page and data in flight)", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "offline-account", account: "rep-a" });
    const slow = gate();
    sw.network(async p => { await slow.wait; return p.startsWith("/api/") ? sw.json({ a: 1 }) : sw.html("أ"); });
    const nav = sw.dispatchFetch("/plans", { navigate: true }), api = sw.dispatchFetch("/api/plans", { referrer: "/plans" });
    await new Promise(r => setTimeout(r, 5));
    await sw.message({ type: "offline-clear" });
    slow.open(); await nav; await api;
    expect(pagesSaved(sw)).toEqual([]);
  });
  it("answers not needed offline are never kept: user accounts, password resets, exports, signed files", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "offline-account", account: "owner" });
    sw.network(() => sw.json({ secret: true }));
    for (const p of ["/api/admin/users", "/api/admin/password-resets", "/api/exports/plans", "/api/library/sign?id=1", "/api/library/file?id=1", "/api/custody/files?id=1", "/api/account/password"]) await sw.dispatchFetch(p, { referrer: "/admin" });
    expect(pagesSaved(sw)).toEqual([]);
    await sw.dispatchFetch("/api/my/home", { referrer: "/" });
    expect(pagesSaved(sw)).toEqual(["elite-pages-v3 /api/my/home"]);
  });
  it("before any account is known nothing personal is saved", async () => {
    const sw = loadServiceWorker();
    sw.network(p => p.startsWith("/api/") ? sw.json({}) : sw.html("x"));
    await sw.dispatchFetch("/", { navigate: true });
    await sw.dispatchFetch("/api/my/home", { referrer: "/" });
    expect(pagesSaved(sw)).toEqual([]);
  });
});

describe("pending sign-out", () => {
  it("offline: no saved page opens, the rep sees that the sign-out is not finished", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "offline-account", account: "rep-a" });
    sw.network(() => sw.html("يوم المندوب أ"));
    await sw.dispatchFetch("/", { navigate: true });
    sw.offline();
    expect(await sw.message({ type: "signout-pending" })).toEqual({ pending: true });
    const page = await sw.dispatchFetch("/", { navigate: true });
    const text = await page!.text();
    expect(page!.status).toBe(503);
    expect(text).not.toContain("يوم المندوب أ");
    expect(text).toContain("لم يكتمل تسجيل الخروج");
    expect(pagesSaved(sw)).toEqual([]);
  });
  it("connection back: the server session is ended first, then the login page opens; the previous account's page is never requested", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "offline-account", account: "rep-a" });
    await sw.message({ type: "signout-pending" });
    sw.network((p, init) => p === "/api/auth/logout" && init.method === "POST" ? sw.json({ ok: true }) : sw.html("يوم المندوب أ"));
    const page = await sw.dispatchFetch("/", { navigate: true });
    expect(sw.calls).toEqual([{ path: "/api/auth/logout", method: "POST" }]);
    expect(page!.status).toBe(302);
    expect(page!.headers.get("location")).toContain("/login");
    // done: the next navigation is a normal one
    await sw.dispatchFetch("/", { navigate: true });
    expect(sw.calls.at(-1)).toEqual({ path: "/", method: "GET" });
  });
  it("the logout answer is an error: still pending, still closed", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "signout-pending" });
    sw.network(p => p === "/api/auth/logout" ? sw.json({ error: "x" }, 500) : sw.html("أ"));
    expect((await sw.dispatchFetch("/visits", { navigate: true }))!.status).toBe(503);
    expect(sw.calls.map(c => c.path)).toEqual(["/api/auth/logout"]);
  });
  it("a new sign-in ends the pending state without calling logout (it would end the new session)", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "signout-pending" });
    expect(await sw.message({ type: "signed-in" })).toEqual({ pending: false });
    sw.network(() => sw.html("يوم المندوب ب"));
    expect(await (await sw.dispatchFetch("/", { navigate: true }))!.text()).toContain("يوم المندوب ب");
    expect(sw.calls.map(c => c.path)).toEqual(["/"]);
  });
});

describe("the rep's products are kept on the device without asking", () => {
  const catalog = (stamp: string, withB = true) => ({ products: [
    { id: "p1", image_available: true, content_updated_at: "c1", brochures: [{ id: "b1", updated_at: stamp }] },
    ...(withB ? [{ id: "p2", image_available: false, brochures: [{ id: "b2", updated_at: "x" }] }] : []),
  ] });
  const file = (body: string, type = "application/pdf") => new Response(body, { status: 200, headers: { "content-type": type } });
  const serve = (sw: ReturnType<typeof loadServiceWorker>, stamp: string, withB = true) => sw.network(p =>
    p === "/api/products/catalog" ? sw.json(catalog(stamp, withB)) : p.startsWith("/api/products/") ? file(`${p}@${stamp}`) : sw.html("صفحة"));
  const assets = (sw: ReturnType<typeof loadServiceWorker>) => sw.calls.map(c => c.path).filter(p => /brochures|image/.test(p));

  it("the warm-up downloads the catalog, every brochure and image; with no connection they open from the device", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "offline-account", account: "rep-a" });
    serve(sw, "v1");
    await sw.message({ type: "offline-warm", paths: ["/products"] });
    expect(assets(sw).sort()).toEqual(["/api/products/brochures/b1", "/api/products/brochures/b2", "/api/products/p1/image"]);
    sw.offline();
    expect(await (await sw.dispatchFetch("/api/products/brochures/b1"))!.text()).toBe("/api/products/brochures/b1@v1");
    expect((await sw.dispatchFetch("/api/products/p1/image"))!.status).toBe(200);
    expect((await (await sw.dispatchFetch("/api/products/catalog"))!.json()).products).toHaveLength(2);
  });
  it("a file is downloaded again only when the catalog says it changed; a product no longer in the catalog is dropped", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "offline-account", account: "rep-a" });
    serve(sw, "v1"); await sw.message({ type: "offline-warm", paths: [] });
    sw.calls.length = 0;
    await sw.message({ type: "offline-warm", paths: [] });
    expect(assets(sw)).toEqual([]); // nothing changed: nothing downloaded
    serve(sw, "v2", false); await sw.message({ type: "offline-warm", paths: [] });
    expect(assets(sw)).toEqual(["/api/products/brochures/b1"]);
    sw.offline();
    expect(await (await sw.dispatchFetch("/api/products/brochures/b1"))!.text()).toBe("/api/products/brochures/b1@v2");
    expect((await sw.dispatchFetch("/api/products/brochures/b2"))!.status).toBe(503);
  });
  it("a failed download keeps the copy already on the device", async () => {
    const sw = loadServiceWorker();
    await sw.message({ type: "offline-account", account: "rep-a" });
    serve(sw, "v1"); await sw.message({ type: "offline-warm", paths: [] });
    sw.network(p => p === "/api/products/catalog" ? sw.json(catalog("v2")) : new Response("x", { status: 500 }));
    await sw.message({ type: "offline-warm", paths: [] });
    sw.offline();
    expect(await (await sw.dispatchFetch("/api/products/brochures/b1"))!.text()).toBe("/api/products/brochures/b1@v1");
  });
  it("the PDF reader's worker is kept too", async () => {
    const sw = loadServiceWorker();
    sw.network(() => file("worker", "text/javascript"));
    await sw.dispatchFetch("/pdf.worker.min.mjs?v=5");
    sw.offline();
    expect(await (await sw.dispatchFetch("/pdf.worker.min.mjs?v=5"))!.text()).toBe("worker");
  });
});
