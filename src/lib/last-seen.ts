import { currentAccount } from "@/lib/offline-account";

/**
 * The last answer a page got, kept for this browser tab only, so coming back to the page shows numbers at once while the
 * fresh ones load. Kept per account: another person signing in on the same tab never sees it. Never the source of truth.
 */
const key = (name: string) => { const a = currentAccount(); return a ? `es-last:${a.id}:${name}` : null; };

export function readLast<T>(name: string): T | null {
  try { const k = key(name), raw = k ? sessionStorage.getItem(k) : null; return raw ? JSON.parse(raw) as T : null; } catch { return null; }
}
export function keepLast(name: string, value: unknown) {
  try { const k = key(name); if (k) sessionStorage.setItem(k, JSON.stringify(value)); } catch { /* storage full or blocked: the page still works, it only waits */ }
}
