"use client";
import { useSyncExternalStore } from "react";
import type { Feed } from "@/lib/notifications/feed";

/**
 * One shared feed for every bell on the page (the top bar and the phone header both mount one): a single poll every
 * minute while the tab is visible, however many bells are mounted.
 */
export type BellState = { feed: Feed | null; error: boolean };
const INITIAL: BellState = { feed: null, error: false };
let state = INITIAL;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight: Promise<void> | null = null;

const emit = () => listeners.forEach(l => l());
const set = (next: BellState) => { state = next; emit(); };
const POLL_MS = 60_000;

export function refreshBell(): Promise<void> {
  inFlight ??= (async () => {
    try {
      const r = await fetch("/api/notifications", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      set({ feed: await r.json() as Feed, error: false });
    } catch { set({ ...state, error: true }); }
    finally { inFlight = null; }
  })();
  return inFlight;
}

const onVisible = () => { if (document.visibilityState === "visible") void refreshBell(); };
const onChanged = () => void refreshBell();

function start() {
  void refreshBell();
  timer = setInterval(onVisible, POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("es:alerts-changed", onChanged);
}
function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  document.removeEventListener("visibilitychange", onVisible);
  window.removeEventListener("es:alerts-changed", onChanged);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => { listeners.delete(listener); if (!listeners.size) stop(); };
}

export const useBell = () => useSyncExternalStore(subscribe, () => state, () => INITIAL);

/** PATCH /api/notifications; true on success. The feed is reloaded afterwards either way. */
export async function patchBell(body: Record<string, unknown>): Promise<boolean> {
  let ok = false;
  try { ok = (await fetch("/api/notifications", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).ok; }
  catch { ok = false; }
  void refreshBell();
  return ok;
}

/** Shows a row as read at once (before the server confirms). */
export function markReadLocally(id: string) {
  const f = state.feed;
  if (!f) return;
  const read = <T extends { id: string; read: boolean }>(rows: T[]) => rows.map(r => r.id === id ? { ...r, read: true } : r);
  const wasUnreadUpdate = f.updates.some(r => r.id === id && !r.read);
  set({ ...state, feed: { ...f, updates: read(f.updates), action: f.action.filter(r => r.id !== id), live: f.live.map(c => ({ ...c, rows: c.rows.filter(r => r.id !== id) })),
    counts: { action: f.counts.action - (f.action.some(r => r.id === id) ? 1 : 0), updates: f.counts.updates - (wasUnreadUpdate ? 1 : 0) } } });
}
