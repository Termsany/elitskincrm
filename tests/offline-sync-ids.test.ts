import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fakeBrowser, gate } from "./helpers/browser-fakes";
import { CHECKIN_QUEUE_KEY, QUEUE_KEY, type QueuedVisit } from "../src/lib/idempotency-queue";

/** Item 3: what the server confirmed is removed by its id, in an update other tabs cannot trample; nothing is sent twice or lost. */
const at = "2026-12-20T08:30:00.000Z";
const checkin = (key: string, doctorId = `doc-${key}`, owner = "rep-a"): QueuedVisit => ({ payload: { doctorId, clientKey: key, checkedInAt: at }, at, doctor: key, owner });
const visit = (key: string, doctorId = `doc-${key}`, owner = "rep-a"): QueuedVisit => ({ payload: { doctorId, idempotencyKey: key, visitedAt: at, sampleItems: [{ productId: "p", quantity: 1, purpose: "trial" }] }, at, doctor: key, owner });
const keys = (b: ReturnType<typeof fakeBrowser>, k: string) => b.storage.list<QueuedVisit>(k).map(x => x.payload.clientKey ?? x.payload.idempotencyKey);
let b: ReturnType<typeof fakeBrowser>;
beforeEach(() => { vi.resetModules(); b = fakeBrowser(); b.signIn("rep-a"); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("check-ins: the queue changes while a send is in flight", () => {
  it("an item removed and an item added during the send: the removed one is not sent, the added one is not lost", async () => {
    const { syncCheckins } = await import("../src/lib/checkin-sync");
    b.storage.map.set(CHECKIN_QUEUE_KEY, JSON.stringify([checkin("A"), checkin("B")]));
    const flight = gate();
    b.answer(async s => { if (s.body?.clientKey === "A") await flight.wait; return { status: 201, body: {} }; });
    const round = syncCheckins();
    await vi.waitFor(() => expect(b.posts("/api/visits/checkins")).toHaveLength(1));
    // meanwhile, in another tab: the rep deletes B and checks in at C
    b.storage.map.set(CHECKIN_QUEUE_KEY, JSON.stringify([checkin("A"), checkin("C")]));
    flight.open();
    await round;
    expect(keys(b, CHECKIN_QUEUE_KEY)).toEqual(["C"]);
    expect(b.posts("/api/visits/checkins").map(s => s.body?.clientKey)).toEqual(["A"]);
  });
  it("the connection returns in two tabs at once: each check-in is sent once", async () => {
    b.storage.map.set(CHECKIN_QUEUE_KEY, JSON.stringify([checkin("A"), checkin("B"), checkin("C")]));
    const tab1 = await import("../src/lib/checkin-sync"); vi.resetModules();
    const tab2 = await import("../src/lib/checkin-sync");
    expect(tab1.syncCheckins).not.toBe(tab2.syncCheckins);
    const [r1, r2] = await Promise.all([tab1.syncCheckins(), tab2.syncCheckins()]);
    expect(b.posts("/api/visits/checkins").map(s => s.body?.clientKey).sort()).toEqual(["A", "B", "C"]);
    expect(r1.synced + r2.synced).toBe(3);
    expect(keys(b, CHECKIN_QUEUE_KEY)).toEqual([]);
  });
  it("the same without the Web Locks API (older Safari): the lease in storage keeps the second tab out", async () => {
    vi.unstubAllGlobals(); b = fakeBrowser({ locks: false }); b.signIn("rep-a");
    b.storage.map.set(CHECKIN_QUEUE_KEY, JSON.stringify([checkin("A"), checkin("B")]));
    const tab1 = await import("../src/lib/checkin-sync"); vi.resetModules();
    const tab2 = await import("../src/lib/checkin-sync");
    await Promise.all([tab1.syncCheckins(), tab2.syncCheckins()]);
    expect(b.posts("/api/visits/checkins").map(s => s.body?.clientKey).sort()).toEqual(["A", "B"]);
    expect(keys(b, CHECKIN_QUEUE_KEY)).toEqual([]);
    // the lease is released: the next round runs
    b.storage.map.set(CHECKIN_QUEUE_KEY, JSON.stringify([checkin("D")]));
    expect((await tab2.syncCheckins()).synced).toBe(1);
  });
});

describe("visits", () => {
  it("expired session (401): the visit stays, and is sent once with the same key after signing in again", async () => {
    const { syncVisits } = await import("../src/lib/visit-sync");
    b.storage.map.set(QUEUE_KEY, JSON.stringify([visit("V1"), visit("V2")]));
    b.answer(() => ({ status: 401, body: { error: "غير مسجل الدخول" } }));
    expect(await syncVisits()).toMatchObject({ synced: 0, stopped: "auth" });
    expect(keys(b, QUEUE_KEY)).toEqual(["V1", "V2"]);
    b.answer(() => ({ status: 201, body: { id: "x" } }));
    expect(await syncVisits()).toMatchObject({ synced: 2, stopped: null });
    const posts = b.posts("/api/visits");
    expect(posts.map(s => s.body?.idempotencyKey)).toEqual(["V1", "V1", "V2"]); // V1 again with its key: the server records it once
    expect(posts[2].body?.sampleItems).toEqual([{ productId: "p", quantity: 1, purpose: "trial" }]);
    expect(keys(b, QUEUE_KEY)).toEqual([]);
  });
  it("a refused visit moves to the failed list with its payload and key; the others go on", async () => {
    const { syncVisits, failedVisits, retryFailedVisit } = await import("../src/lib/visit-sync");
    b.storage.map.set(QUEUE_KEY, JSON.stringify([visit("V1"), visit("V2")]));
    b.answer(s => s.body?.idempotencyKey === "V1" ? { status: 400, body: { error: "مرفوض" } } : { status: 201, body: { id: "x" } });
    expect(await syncVisits()).toMatchObject({ synced: 1, failed: 1 });
    expect(failedVisits().map(f => [f.payload.idempotencyKey, f.reason])).toEqual([["V1", "مرفوض"]]);
    expect(keys(b, QUEUE_KEY)).toEqual([]);
    expect(await retryFailedVisit("V1")).toEqual({ ok: true });
    expect(keys(b, QUEUE_KEY)).toEqual(["V1"]);
    expect(failedVisits()).toEqual([]);
  });
  it("a visit waits until its check-in reached the server", async () => {
    const { syncVisits } = await import("../src/lib/visit-sync");
    b.storage.map.set(CHECKIN_QUEUE_KEY, JSON.stringify([checkin("K1", "doc-1")]));
    b.storage.map.set(QUEUE_KEY, JSON.stringify([visit("V1", "doc-1"), visit("V2", "doc-2")]));
    b.answer(s => s.url === "/api/visits/checkins" ? { status: 503 } : { status: 201, body: { id: "x" } });
    expect(await syncVisits()).toMatchObject({ synced: 1, held: 1 });
    expect(b.posts("/api/visits").map(s => s.body?.idempotencyKey)).toEqual(["V2"]); // V1 was not sent ahead of its check-in
    expect(keys(b, QUEUE_KEY)).toEqual(["V1"]);
    b.answer(() => ({ status: 201, body: { id: "x" } }));
    expect(await syncVisits()).toMatchObject({ synced: 1, held: 0 });
    const order = b.sent.filter(s => s.method === "POST").map(s => s.body?.clientKey ?? s.body?.idempotencyKey);
    expect(order.lastIndexOf("K1")).toBeLessThan(order.lastIndexOf("V1"));
  });
  it("an item queued by an older build without a key gets one before its first send, and keeps it", async () => {
    const { syncVisits } = await import("../src/lib/visit-sync");
    b.storage.map.set(QUEUE_KEY, JSON.stringify([{ payload: { doctorId: "d", visitedAt: at }, at, owner: "rep-a" }]));
    b.answer(() => ({ status: 503 }));
    await syncVisits();
    const key = b.storage.list<QueuedVisit>(QUEUE_KEY)[0].payload.idempotencyKey;
    expect(typeof key).toBe("string");
    await syncVisits();
    expect(b.posts("/api/visits").map(s => s.body?.idempotencyKey)).toEqual([key, key]);
  });
  it("no «drop the first N» left in the queue code", () => {
    for (const f of ["src/lib/checkin-sync.ts", "src/app/visits/new/NewVisitClient.tsx", "src/lib/offline-sync.ts"]) expect(readFileSync(f, "utf8"), f).not.toMatch(/\.slice\((sent|queue\.length)/);
  });
});
