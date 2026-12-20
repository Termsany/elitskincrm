/** Small stand-ins for the browser pieces the offline queues use (localStorage, Web Locks, the signed-in account in the page). */
import { vi } from "vitest";

export class FakeStorage {
  map = new Map<string, string>();
  /** "full": setItem throws QuotaExceededError; "blocked": every access throws SecurityError. */
  mode: "ok" | "full" | "blocked" = "ok";
  private guard() { if (this.mode === "blocked") throw Object.assign(new Error("The operation is insecure."), { name: "SecurityError" }); }
  getItem(k: string) { this.guard(); return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) {
    this.guard();
    if (this.mode === "full") throw Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError", code: 22 });
    this.map.set(k, String(v));
  }
  removeItem(k: string) { this.guard(); this.map.delete(k); }
  key(i: number) { this.guard(); return [...this.map.keys()][i] ?? null; }
  get length() { this.guard(); return this.map.size; }
  list<T>(k: string): T[] { return JSON.parse(this.map.get(k) || "[]") as T[]; }
}

/** navigator.locks shared by every "tab" (module instance) of a test. */
export class FakeLocks {
  private held = new Map<string, Promise<unknown>>();
  async request<T>(name: string, a: { ifAvailable?: boolean } | ((lock: object | null) => Promise<T> | T), b?: (lock: object | null) => Promise<T> | T): Promise<T> {
    const opts = typeof a === "function" ? {} : a, run = (typeof a === "function" ? a : b)!;
    if (opts.ifAvailable && this.held.has(name)) return run(null);
    while (this.held.has(name)) await this.held.get(name);
    const p = (async () => run({ name }))();
    const done = p.catch(() => undefined).finally(() => { if (this.held.get(name) === done) this.held.delete(name); });
    this.held.set(name, done);
    return p;
  }
}

export type Sent = { url: string; method: string; body: Record<string, unknown> | null; account: string | null };
type Answer = { status: number; body?: unknown; redirected?: boolean } | Error;

/** Installs the fakes on globalThis; `signIn` changes the account the page shows (AppShell's data-es-account). */
export function fakeBrowser(opts: { locks?: boolean } = {}) {
  const storage = new FakeStorage(), locks = new FakeLocks(), sent: Sent[] = [];
  let account: { id: string; name: string } | null = null;
  let answer: (s: Sent) => Answer | Promise<Answer> = () => ({ status: 201, body: {} });
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("navigator", { onLine: true, ...(opts.locks === false ? {} : { locks }) });
  vi.stubGlobal("document", { querySelector: (sel: string) => sel.includes("data-es-account") && account ? { dataset: { esAccount: account.id, esAccountName: account.name } } : null });
  vi.stubGlobal("window", { dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal("fetch", async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const s: Sent = { url: String(url), method: init.method || "GET", body: init.body ? JSON.parse(init.body) as Record<string, unknown> : null, account: init.headers?.["x-es-account"] ?? null };
    sent.push(s);
    const a = await answer(s);
    if (a instanceof Error) throw a;
    return { status: a.status, ok: a.status >= 200 && a.status < 300, redirected: !!a.redirected, json: async () => a.body ?? null };
  });
  return {
    storage, sent,
    signIn(id: string, name = id) { account = { id, name }; },
    signedOutPage() { account = null; },
    answer(f: typeof answer) { answer = f; },
    posts: (path: string) => sent.filter(s => s.method === "POST" && s.url === path),
  };
}

/** A promise the test resolves by hand, to hold a request "in flight". */
export function gate<T = void>() {
  let open!: (v: T) => void;
  const wait = new Promise<T>(r => { open = r; });
  return { wait, open };
}
