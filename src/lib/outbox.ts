"use client";
/**
 * Offline outbox (browser IndexedDB) for the rep's expenses and HR requests: saved on the device with no connection,
 * sent by itself when the connection is back. Photos and PDFs are kept as files, so localStorage's size limit does not
 * apply. Each item carries a key the server remembers, so sending it twice never makes two (see migration 102).
 * Same rules as the visits queue (lib/idempotency-queue): 2xx → done; 401 → wait for sign-in; other 4xx → failed, with
 * the server's reason, shown to the rep; network / 5xx → try again later.
 */
import { classifyOfflineResponse } from "@/lib/idempotency-queue";

export type OutboxKind = "expense" | "hr";
export type OutboxFile = { name: string; type: string; blob: Blob };
export type OutboxItem = {
  key: string; kind: OutboxKind; label: string; at: string;
  payload: Record<string, string | number | boolean | null>;
  files: OutboxFile[];
  /** set when the expense itself reached the server and only receipts are left */
  serverId?: string;
  failed?: { status: number; reason: string; at: string };
};

const DB = "elite-outbox", STORE = "items", EVENT = "elite-outbox-change";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: "key" }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode), s = t.objectStore(STORE);
    const r = run(s);
    t.oncomplete = () => { db.close(); resolve(r ? (r as IDBRequest<T>).result : undefined); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}
const changed = () => window.dispatchEvent(new Event(EVENT));

export function newKey() {
  return (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^\w-]/g, "");
}
export async function listOutbox(kind?: OutboxKind): Promise<OutboxItem[]> {
  if (typeof indexedDB === "undefined") return [];
  const all = (await tx<OutboxItem[]>("readonly", s => s.getAll()).catch(() => [])) || [];
  return all.filter(i => !kind || i.kind === kind).sort((a, b) => a.at.localeCompare(b.at));
}
export async function addToOutbox(item: Omit<OutboxItem, "key" | "at"> & { key?: string }) {
  const full: OutboxItem = { ...item, key: item.key || newKey(), at: new Date().toISOString() };
  await tx("readwrite", s => s.put(full)); changed();
  return full;
}
async function put(item: OutboxItem) { await tx("readwrite", s => s.put(item)); changed(); }
export async function removeFromOutbox(key: string) { await tx("readwrite", s => s.delete(key)); changed(); }
export function onOutboxChange(f: () => void) { window.addEventListener(EVENT, f); return () => window.removeEventListener(EVENT, f); }

/** True when fetch failed for lack of a connection (not because the server refused). */
export const isNetworkError = (e: unknown) => e instanceof TypeError || (typeof navigator !== "undefined" && !navigator.onLine);

const reasonOf = async (r: Response) => {
  const j = await r.json().catch(() => null) as { error?: unknown } | null;
  return typeof j?.error === "string" ? j.error : `رفض الخادم الطلب (${r.status})`;
};

/** Sends one item. Returns false to stop this round (no connection, server trouble or signed out). */
async function send(item: OutboxItem): Promise<boolean> {
  let r: Response;
  try {
    if (item.kind === "expense") {
      if (!item.serverId) {
        r = await fetch("/api/expenses", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...item.payload, client_key: item.key }) });
        const c = classifyOfflineResponse(r.status, r.redirected);
        if (c === "quarantine") { await put({ ...item, failed: { status: r.status, reason: await reasonOf(r), at: new Date().toISOString() } }); return true; }
        if (c !== "success") return false;
        const j = await r.json().catch(() => null) as { id?: string } | null;
        if (!j?.id) return false;
        item = { ...item, serverId: j.id }; await put(item);
      }
      while (item.files.length) {
        const f = item.files[0], fd = new FormData();
        fd.append("file", new File([f.blob], f.name, { type: f.type }));
        r = await fetch(`/api/expenses/${item.serverId}/receipts`, { method: "POST", body: fd });
        const c = classifyOfflineResponse(r.status, r.redirected);
        if (c === "retry" || c === "auth") return false;
        // a refused photo is dropped (the expense is already in): the rep can attach it again from the expense
        item = { ...item, files: item.files.slice(1) }; await put(item);
      }
      await removeFromOutbox(item.key); return true;
    }
    const fd = new FormData();
    for (const [k, v] of Object.entries(item.payload)) if (v !== null) fd.set(k, String(v));
    fd.set("client_key", item.key);
    if (item.files[0]) fd.set("file", new File([item.files[0].blob], item.files[0].name, { type: item.files[0].type }));
    r = await fetch("/api/hr-requests", { method: "POST", body: fd });
    const c = classifyOfflineResponse(r.status, r.redirected);
    if (c === "quarantine") { await put({ ...item, failed: { status: r.status, reason: await reasonOf(r), at: new Date().toISOString() } }); return true; }
    if (c !== "success") return false;
    await removeFromOutbox(item.key); return true;
  } catch { return false; }
}

let flushing: Promise<number> | null = null;
/** Sends what is waiting, oldest first. Returns how many were sent. */
export function flushOutbox(): Promise<number> {
  if (flushing) return flushing;
  flushing = (async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return 0;
    let sent = 0;
    for (const item of await listOutbox()) {
      if (item.failed) continue;
      const before = item.key;
      if (!(await send(item))) break;
      if (!(await listOutbox()).some(i => i.key === before && i.failed)) sent++;
    }
    return sent;
  })().finally(() => { flushing = null; });
  return flushing;
}
