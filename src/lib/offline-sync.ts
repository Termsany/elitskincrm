/**
 * Client: one offline queue (visits or check-ins) kept in localStorage — who owns each entry, saving with an explicit result,
 * and the sending round. Rules (tests: offline-storage-result, offline-account-binding, offline-sync-ids):
 * - an entry is saved with the account on the page and sent only while that same account is signed in; entries of another
 *   account, or with no account (saved by an older build), stay on the device untouched until their owner decides;
 * - a round sends this account's entries oldest first, and takes out exactly the ones the server answered, by id, in a locked
 *   read-change-write — so an entry added or deleted meanwhile, here or in another tab, is neither lost nor sent by mistake;
 * - one round at a time across tabs; the round stops when the session expires or the browser moves to another account.
 */
import { byOwner, flushQueue, isFailed, isQueued, itemId, type FailedVisit, type QueuedVisit, type QueueResponseClass } from "@/lib/idempotency-queue";
import { currentAccount, sessionMoved } from "@/lib/offline-account";
import { mutateStored, readStored, withRoundLock, type StoreFailure, type WriteResult } from "@/lib/offline-store";

export type SyncResult = { synced: number; failed: number; held: number; stopped: QueueResponseClass | null; busy: boolean; storage: StoreFailure | null };
const NOTHING: SyncResult = { synced: 0, failed: 0, held: 0, stopped: null, busy: false, storage: null };
export type QueueState = {
  /** waiting to be sent by the signed-in account */ mine: QueuedVisit[];
  /** saved before entries carried an account: sent only after the rep says they are theirs */ unknown: QueuedVisit[];
  /** saved by another account on this device: kept for it */ others: QueuedVisit[];
  /** refused by the server (this account's, and ownerless ones) */ failed: FailedVisit[];
  storage: StoreFailure | null;
};
type Config = {
  queueKey: string; failedKey: string; url: string;
  /** the payload field holding the entry's id */ idField: "idempotencyKey" | "clientKey";
  prepare?: (item: QueuedVisit) => Record<string, unknown>;
  /** runs before a round (visits: send the check-ins first) */ before?: () => Promise<unknown>;
  /** true while this entry must wait (visits: its check-in is still on the device) */ hold?: (item: QueuedVisit) => boolean;
};

export function makeQueue(cfg: Config) {
  const queue = () => readStored(cfg.queueKey, isQueued);
  const failedList = () => readStored(cfg.failedKey, isFailed);
  const account = () => currentAccount();

  function state(): QueueState {
    const q = queue(), f = failedList(), me = account()?.id ?? null;
    const parts = byOwner(q.ok ? q.items : [], me);
    return { ...parts, failed: (f.ok ? f.items : []).filter(x => !x.owner || x.owner === me), storage: !q.ok ? q.reason : !f.ok ? f.reason : null };
  }
  /** Saves (or replaces, by id) an entry for the signed-in account. The caller announces «حُفظ» only on `ok`. */
  function add(item: QueuedVisit): Promise<WriteResult> {
    const id = itemId(item);
    return mutateStored(cfg.queueKey, isQueued, items => [...items.filter(x => !(itemId(x) === id && x.owner === item.owner)), item]);
  }
  /** Deletes one waiting entry: the signed-in account's own, or an ownerless one. Never another account's. */
  function remove(id: string, scope: "mine" | "unknown"): Promise<WriteResult> {
    const me = account()?.id;
    return mutateStored(cfg.queueKey, isQueued, items => items.filter(x => !(itemId(x) === id && (scope === "mine" ? !!me && x.owner === me : !x.owner))));
  }
  /** The rep confirms an ownerless entry is theirs: from now on it is sent with their account. */
  function claim(id: string): Promise<WriteResult> {
    const me = account();
    if (!me) return Promise.resolve({ ok: true });
    return mutateStored(cfg.queueKey, isQueued, items => items.map(x => itemId(x) === id && !x.owner ? { ...x, owner: me.id, ...(me.name ? { ownerName: me.name } : {}) } : x));
  }
  const mayTouch = (x: QueuedVisit) => !x.owner || x.owner === account()?.id;
  function dropFailed(id: string): Promise<WriteResult> {
    return mutateStored(cfg.failedKey, isFailed, items => items.filter(x => !(itemId(x) === id && mayTouch(x))));
  }
  /** Back to the queue with the same payload and key (the server still records it once). An ownerless one stays ownerless. */
  async function retryFailed(id: string): Promise<WriteResult> {
    const f = failedList();
    if (!f.ok) return f;
    const item = f.items.find(x => itemId(x) === id && mayTouch(x));
    if (!item) return { ok: true };
    const back: QueuedVisit = { payload: item.payload, at: item.at, ...(item.doctor ? { doctor: item.doctor } : {}), ...(item.owner ? { owner: item.owner, ...(item.ownerName ? { ownerName: item.ownerName } : {}) } : {}) };
    const saved = await add(back);
    return saved.ok ? dropFailed(id) : saved;
  }

  async function round(me: string, beat: () => void): Promise<SyncResult> {
    // entries from an older build may lack the key the server deduplicates on: give it once, and keep it
    const first = queue();
    if (!first.ok) return { ...NOTHING, storage: first.reason };
    if (first.items.some(x => x.owner === me && !x.payload[cfg.idField])) {
      const stamped = await mutateStored(cfg.queueKey, isQueued, items => items.map(x => x.owner === me && !x.payload[cfg.idField] ? { ...x, payload: { ...x.payload, [cfg.idField]: crypto.randomUUID() } } : x));
      if (!stamped.ok) return { ...NOTHING, storage: stamped.reason };
    }
    const q = queue();
    if (!q.ok) return { ...NOTHING, storage: q.reason };
    const mine = q.items.filter(x => x.owner === me);
    if (!mine.length) return NOTHING;
    const stillQueued = (item: QueuedVisit) => { const now = queue(); return !now.ok || now.items.some(x => x.owner === me && itemId(x) === itemId(item)); };
    const r = await flushQueue(mine, async payload => {
      const res = await fetch(cfg.url, { method: "POST", headers: { "content-type": "application/json", "x-es-account": me }, body: JSON.stringify(payload) });
      return { status: res.status, redirected: res.redirected, body: await res.json().catch(() => null) };
    }, () => new Date(), cfg.prepare, item => {
      beat();
      if (account()?.id !== me || sessionMoved(me)) return "stop";
      if (!stillQueued(item)) return "skip";
      return cfg.hold?.(item) ? "hold" : "send";
    });
    let storage: StoreFailure | null = null;
    // refused entries reach the failed list before they leave the queue: a failure in between cannot lose one
    if (r.failed.length) {
      const ids = new Set(r.failed.map(itemId));
      const w = await mutateStored(cfg.failedKey, isFailed, items => [...items.filter(x => !(ids.has(itemId(x)) && x.owner === me)), ...r.failed]);
      if (!w.ok) storage = w.reason;
    }
    const done = new Set(storage ? r.done.filter(id => !r.failed.some(f => itemId(f) === id)) : r.done);
    if (done.size) {
      const w = await mutateStored(cfg.queueKey, isQueued, items => items.filter(x => !(x.owner === me && done.has(itemId(x)))));
      if (!w.ok) storage = w.reason; // still in the queue: sent again next round with the same key, recorded once
    }
    return { synced: r.synced, failed: r.failed.length, held: r.held, stopped: r.stopped, busy: false, storage };
  }

  let running: Promise<SyncResult> | null = null;
  /** Sends what waits for the signed-in account. A call during a round waits for it and reports nothing, so it is announced once. */
  function sync(): Promise<SyncResult> {
    if (running) return running.then(() => NOTHING);
    return running = (async () => {
      const me = account()?.id;
      if (!me) return NOTHING;
      if (sessionMoved(me)) return { ...NOTHING, stopped: "account" as const };
      if (cfg.before) await cfg.before().catch(() => null);
      const r = await withRoundLock(`es-sync:${cfg.queueKey}`, beat => round(me, beat));
      return r === "busy" ? { ...NOTHING, busy: true } : r;
    })().finally(() => { running = null; });
  }
  return { state, add, remove, claim, dropFailed, retryFailed, sync };
}
