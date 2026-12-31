"use client";
/**
 * Offline outbox (browser IndexedDB) for the rep's expenses, HR requests and product presentations: saved on the device with no connection,
 * sent by itself when the connection is back. Photos and PDFs are kept as files, so localStorage's size limit does not
 * apply. Each item carries a key the server remembers, so sending it twice never makes two (see migration 102).
 * Same rules as the visits queue (lib/idempotency-queue): 2xx → done; 401 → wait for sign-in; other 4xx → failed, with
 * the server's reason, shown to the rep; network / 5xx → try again later.
 */
import { classifyOfflineResponse } from "@/lib/idempotency-queue";
import { currentAccount } from "@/lib/offline-account";

export type OutboxKind = "expense" | "hr" | "detailing";
export type OutboxFile = { name: string; type: string; blob: Blob };
export type OutboxItem = {
  key: string; kind: OutboxKind; label: string; at: string;
  payload: Record<string, string | number | boolean | null>;
  /** presentations: the account that showed it; it waits while another rep is signed in on the same iPad */
  account?: string;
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
    if (item.kind === "detailing") {
      r = await fetch("/api/detailing", { method: "POST", headers: { "content-type": "application/json", ...(item.account ? { "x-es-account": item.account } : {}) }, body: String(item.payload.body) });
      const c = classifyOfflineResponse(r.status, r.redirected, r.status === 409 ? await r.json().catch(() => null) : undefined);
      // a refused record is dropped: there is nothing in it the rep could correct
      if (c !== "success" && c !== "quarantine") return false;
      await removeFromOutbox(item.key); return true;
    }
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
      if (item.failed || (item.account && item.account !== currentAccount()?.id)) continue;
      const before = item.key;
      if (!(await send(item))) { if (item.kind === "detailing") continue; break; } // a presentation never holds back an expense or a request
      // presentations go quietly: the rep never asked for them to be sent
      if (item.kind !== "detailing" && !(await listOutbox()).some(i => i.key === before && i.failed)) sent++;
    }
    return sent;
  })().finally(() => { flushing = null; });
  return flushing;
}

/** Keeps a finished presentation on the device, then sends it: with no connection it goes by itself later, once. */
export async function saveDetailing(record: Record<string, unknown>) {
  const key = newKey(), body = JSON.stringify({ ...record, clientKey: key });
  try {
    await addToOutbox({ key, kind: "detailing", label: "عرض منتج", payload: { body }, files: [], account: currentAccount()?.id });
  } catch {
    // the device cannot store it (full or private mode): one direct try
    await fetch("/api/detailing", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
    return;
  }
  // a send already running took its list before this one was added: wait for it, then send again
  await flushOutbox(); await flushOutbox();
}
