/**
 * Client: reading and writing the lists kept in localStorage, with an explicit result. A write that failed (storage full, or
 * blocked by the browser) is reported, never swallowed, so a screen says «حُفظ على الجهاز» only when it is true. Stored data that
 * cannot be read is copied aside under UNREADABLE (never overwritten), and when even that is impossible the list is left alone.
 */
export type StoreFailure = "full" | "blocked" | "corrupt";
export type WriteResult = { ok: true } | { ok: false; reason: StoreFailure };
export type ReadResult<T> = { ok: true; items: T[] } | { ok: false; reason: "blocked" | "corrupt" };
const UNREADABLE = "elite_offline_unreadable:";
const CHANGE = "elite-offline-change";

/** What the rep reads when the device could not keep the work. */
export function storageFailureText(reason: StoreFailure): string {
  if (reason === "full") return "مساحة التخزين على الجهاز ممتلئة";
  if (reason === "blocked") return "المتصفح يمنع الحفظ على الجهاز (تصفح خاص أو إعدادات الخصوصية)";
  return "بيانات محفوظة سابقًا على الجهاز تعذرت قراءتها";
}

function isQuota(e: unknown): boolean {
  const x = e as { name?: unknown; code?: unknown } | null;
  return !!x && (x.name === "QuotaExceededError" || x.name === "NS_ERROR_DOM_QUOTA_REACHED" || x.code === 22 || x.code === 1014);
}
/** Writes and reads back: some browsers accept the call and keep nothing. */
function put(key: string, value: string): WriteResult {
  try {
    localStorage.setItem(key, value);
    return localStorage.getItem(key) === value ? { ok: true } : { ok: false, reason: "blocked" };
  } catch (e) { return { ok: false, reason: isQuota(e) ? "full" : "blocked" }; }
}
const setAside = (key: string, raw: string) => put(`${UNREADABLE}${key}:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, raw).ok;

/** Keys of the unreadable copies kept on this device (shown to the rep as a count; nothing deletes them automatically). */
export function unreadableCopies(): string[] {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(UNREADABLE)) keys.push(k); }
    return keys;
  } catch { return []; }
}

export function readStored<T>(key: string, valid: (v: unknown) => v is T): ReadResult<T> {
  let raw: string | null;
  try { raw = localStorage.getItem(key); } catch { return { ok: false, reason: "blocked" }; }
  if (raw === null || raw === "") return { ok: true, items: [] };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
  if (Array.isArray(parsed)) {
    const good = parsed.filter(valid);
    if (good.length === parsed.length) return { ok: true, items: good };
    // some entries are broken: keep them aside, keep the good ones in place
    if (!setAside(key, JSON.stringify(parsed.filter(x => !valid(x)))) || !put(key, JSON.stringify(good)).ok) return { ok: false, reason: "corrupt" };
    return { ok: true, items: good };
  }
  if (!setAside(key, raw)) return { ok: false, reason: "corrupt" };
  try { localStorage.removeItem(key); } catch { return { ok: false, reason: "corrupt" }; }
  return { ok: true, items: [] };
}

type LockManagerLike = { request: <T>(name: string, a: { ifAvailable?: boolean } | ((lock: unknown) => T | Promise<T>), b?: (lock: unknown) => T | Promise<T>) => Promise<T> };
const lockManager = (): LockManagerLike | null => {
  const l = typeof navigator === "undefined" ? null : (navigator as unknown as { locks?: LockManagerLike }).locks;
  return l && typeof l.request === "function" ? l : null;
};
const announce = () => { try { window.dispatchEvent(new Event(CHANGE)); } catch { /* not in a window */ } };
/** Runs `f` when one of the lists changed, in this tab or another one. */
export function onOfflineChange(f: () => void) {
  window.addEventListener(CHANGE, f); window.addEventListener("storage", f);
  return () => { window.removeEventListener(CHANGE, f); window.removeEventListener("storage", f); };
}

/**
 * Read → change → write as one step. With the Web Locks API no other tab can write the list in between; without it (older
 * Safari) the three steps still run without a pause, which leaves only the browser's own cross-process window.
 */
export async function mutateStored<T>(key: string, valid: (v: unknown) => v is T, change: (items: T[]) => T[]): Promise<WriteResult> {
  const run = (): WriteResult => {
    const r = readStored(key, valid);
    if (!r.ok) return r;
    const w = put(key, JSON.stringify(change(r.items)));
    if (w.ok) announce();
    return w;
  };
  const locks = lockManager();
  if (!locks) return run();
  try { return await locks.request(`es-store:${key}`, run); } catch { return run(); }
}

/** Before the rep relies on the device (the visit form): can it keep a few kilobytes right now? */
export function probeStorage(): WriteResult {
  const key = "elite_offline_probe", r = put(key, "x".repeat(4096));
  try { localStorage.removeItem(key); } catch { /* blocked: already reported */ }
  return r;
}

const TAB = Math.random().toString(36).slice(2) + Date.now().toString(36);
const LEASE_MS = 120_000;
/**
 * One sending round at a time across the tabs of this browser. Returns "busy" when another tab is sending. With the Web Locks
 * API the lock ends with the tab; without it a lease in localStorage does the job and expires by itself after two minutes
 * (`beat` renews it between items).
 */
export async function withRoundLock<T>(name: string, run: (beat: () => void) => Promise<T>): Promise<T | "busy"> {
  const locks = lockManager();
  if (locks) return locks.request<T | "busy">(name, { ifAvailable: true }, lock => lock ? run(() => undefined) : "busy");
  const key = `elite_offline_lease:${name}`;
  const mine = () => { try { return (JSON.parse(localStorage.getItem(key) || "null") as { id?: string } | null)?.id === TAB; } catch { return false; } };
  const beat = () => { try { localStorage.setItem(key, JSON.stringify({ id: TAB, until: Date.now() + LEASE_MS })); } catch { /* storage blocked: nothing is queued either */ } };
  try {
    const held = JSON.parse(localStorage.getItem(key) || "null") as { id?: string; until?: number } | null;
    if (held && held.id !== TAB && Number(held.until) > Date.now()) return "busy";
    beat();
    if (!mine()) return "busy";
  } catch { /* storage blocked or unreadable lease: go on alone */ }
  try { return await run(beat); } finally { try { if (mine()) localStorage.removeItem(key); } catch { /* storage blocked */ } }
}
