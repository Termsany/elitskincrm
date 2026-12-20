/** Runs public/sw.js in a sandbox with an in-memory Cache Storage and a scripted network, to test what it saves and serves. */
import vm from "node:vm";
import { readFileSync } from "node:fs";

const ORIGIN = "https://crm.test";
const abs = (k: unknown) => new URL(typeof k === "string" ? k : (k as { url: string }).url, ORIGIN).href;
class MemCache {
  map = new Map<string, Response>();
  async match(k: unknown) { return this.map.get(abs(k))?.clone(); }
  async put(k: unknown, r: Response) { this.map.set(abs(k), r); }
  async delete(k: unknown) { return this.map.delete(abs(k)); }
  async keys() { return [...this.map.keys()].map(url => ({ url })); }
}
type Net = (path: string, init: { method: string; body?: string }) => Response | Promise<Response>;
type FetchEvent = { request: unknown; resultingClientId: string; clientId: string; respondWith: (p: Promise<Response> | Response) => void; waitUntil: (p: Promise<unknown>) => void };

export function loadServiceWorker() {
  const stores = new Map<string, MemCache>(), handlers = new Map<string, (e: never) => void>(), calls: { path: string; method: string }[] = [];
  let net: Net = () => { throw new TypeError("Failed to fetch"); };
  const caches = {
    open: async (n: string) => { if (!stores.has(n)) stores.set(n, new MemCache()); return stores.get(n)!; },
    delete: async (n: string) => stores.delete(n), keys: async () => [...stores.keys()],
  };
  const fetchStub = async (input: unknown, init: { method?: string; body?: string } = {}) => {
    const url = new URL(abs(input)), method = init.method || (input as { method?: string }).method || "GET";
    calls.push({ path: url.pathname + url.search, method });
    const r = await net(url.pathname + url.search, { method, body: init.body });
    Object.defineProperty(r, "type", { value: "basic" });
    return r;
  };
  const self = {
    location: new URL(ORIGIN + "/sw.js"), addEventListener: (t: string, f: (e: never) => void) => { handlers.set(t, f); },
    skipWaiting: async () => undefined, clients: { claim: async () => undefined, matchAll: async () => [] }, registration: {},
  };
  const ctx = vm.createContext({ self, caches, fetch: fetchStub, Response, Request, URL, Headers, Promise, Date, JSON, Map, Set, Array, Object, setTimeout, clearTimeout, console, atob, Uint8Array, Error, TypeError });
  vm.runInContext(readFileSync("public/sw.js", "utf8"), ctx, { filename: "sw.js" });

  async function dispatchFetch(path: string, opts: { navigate?: boolean; referrer?: string } = {}): Promise<Response | null> {
    const waits: Promise<unknown>[] = []; let answer: Promise<Response> | Response | null = null;
    const request = { url: ORIGIN + path, method: "GET", mode: opts.navigate ? "navigate" : "cors", headers: new Headers(), referrer: opts.referrer ? ORIGIN + opts.referrer : "" };
    (handlers.get("fetch") as unknown as (e: FetchEvent) => void)({ request, resultingClientId: "c1", clientId: "c1", respondWith: p => { answer = p; }, waitUntil: p => { waits.push(p); } });
    const r = answer ? await answer : null;
    await Promise.all(waits);
    return r;
  }
  /** Sends a message and resolves with the reply on the port (null when the worker does not answer). */
  function message(data: Record<string, unknown>, wait = true): Promise<unknown> {
    const waits: Promise<unknown>[] = []; let reply: unknown = null;
    (handlers.get("message") as unknown as (e: { data: unknown; ports: { postMessage: (m: unknown) => void }[]; source: { id: string }; waitUntil: (p: Promise<unknown>) => void }) => void)(
      { data, ports: [{ postMessage: m => { reply = m; } }], source: { id: "c1" }, waitUntil: p => { waits.push(p); } });
    const all = Promise.all(waits).then(() => reply);
    return wait ? all : Promise.resolve(all);
  }
  const html = (body: string) => new Response(`<html><body>${body}</body></html>`, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
  return {
    dispatchFetch, message, calls, html, json,
    network(f: Net) { net = f; }, offline() { net = () => { throw new TypeError("Failed to fetch"); }; },
    saved: () => [...stores.entries()].flatMap(([name, c]) => [...c.map.keys()].map(u => `${name} ${new URL(u).pathname}`)),
  };
}
