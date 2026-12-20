import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser, gate } from "./helpers/browser-fakes";
import { CHECKIN_QUEUE_KEY, QUEUE_KEY, type QueuedVisit } from "../src/lib/idempotency-queue";

/** Item 2: what waits on a shared device belongs to the account that saved it. */
const at = "2026-12-20T08:30:00.000Z";
const visit = (key: string, owner?: string, ownerName?: string): QueuedVisit => ({ payload: { doctorId: `doc-${key}`, idempotencyKey: key, visitedAt: at }, at, doctor: key, ...(owner ? { owner, ownerName } : {}) });
const checkin = (key: string, owner?: string): QueuedVisit => ({ payload: { doctorId: `doc-${key}`, clientKey: key, checkedInAt: at }, at, ...(owner ? { owner } : {}) });
const keys = (b: ReturnType<typeof fakeBrowser>, k: string) => b.storage.list<QueuedVisit>(k).map(x => x.payload.clientKey ?? x.payload.idempotencyKey);
let b: ReturnType<typeof fakeBrowser>;
beforeEach(() => { vi.resetModules(); b = fakeBrowser(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("queues bound to the account", () => {
  it("only the signed-in account's items are sent; another account's and ownerless ones stay on the device", async () => {
    b.storage.map.set(QUEUE_KEY, JSON.stringify([visit("A1", "rep-a", "مندوب أ"), visit("OLD"), visit("B1", "rep-b")]));
    b.storage.map.set(CHECKIN_QUEUE_KEY, JSON.stringify([checkin("KA", "rep-a"), checkin("KOLD"), checkin("KB", "rep-b")]));
    b.signIn("rep-b", "مندوب ب");
    const { syncVisits, visitQueueState } = await import("../src/lib/visit-sync");
    expect(await syncVisits()).toMatchObject({ synced: 1 });
    expect(b.posts("/api/visits").map(s => [s.body?.idempotencyKey, s.account])).toEqual([["B1", "rep-b"]]);
    expect(b.posts("/api/visits/checkins").map(s => [s.body?.clientKey, s.account])).toEqual([["KB", "rep-b"]]);
    expect(keys(b, QUEUE_KEY)).toEqual(["A1", "OLD"]);
    expect(keys(b, CHECKIN_QUEUE_KEY)).toEqual(["KA", "KOLD"]);
    const s = visitQueueState();
    expect(s.mine).toEqual([]);
    expect(s.unknown.map(x => x.payload.idempotencyKey)).toEqual(["OLD"]);
    expect(s.others.map(x => [x.payload.idempotencyKey, x.ownerName])).toEqual([["A1", "مندوب أ"]]);
  });
  it("an ownerless item is sent only after the rep says it is theirs; deleting it is a separate, explicit act", async () => {
    b.storage.map.set(QUEUE_KEY, JSON.stringify([visit("OLD1"), visit("OLD2"), visit("A1", "rep-a")]));
    b.signIn("rep-b");
    const v = await import("../src/lib/visit-sync");
    await v.syncVisits();
    expect(b.posts("/api/visits")).toEqual([]);
    expect(await v.claimUnknownVisit("OLD1")).toEqual({ ok: true });
    expect(await v.dropUnknownVisit("OLD2")).toEqual({ ok: true });
    await v.syncVisits();
    expect(b.posts("/api/visits").map(s => s.body?.idempotencyKey)).toEqual(["OLD1"]);
    expect(keys(b, QUEUE_KEY)).toEqual(["A1"]); // the other account's visit cannot be claimed or dropped from here
    expect(await v.claimUnknownVisit("A1")).toEqual({ ok: true });
    expect(b.storage.list<QueuedVisit>(QUEUE_KEY)[0].owner).toBe("rep-a");
  });
  it("no account on the page (signed out): nothing is sent", async () => {
    b.storage.map.set(QUEUE_KEY, JSON.stringify([visit("A1", "rep-a")]));
    const { syncVisits } = await import("../src/lib/visit-sync");
    expect(await syncVisits()).toMatchObject({ synced: 0 });
    expect(b.sent).toEqual([]);
  });
  it("the session changes in another tab during a round: the round stops before the next item", async () => {
    b.storage.map.set(QUEUE_KEY, JSON.stringify([visit("A1", "rep-a"), visit("A2", "rep-a")]));
    b.signIn("rep-a");
    const { syncVisits } = await import("../src/lib/visit-sync");
    const { markAccount } = await import("../src/lib/offline-account");
    markAccount("rep-a");
    const flight = gate();
    b.answer(async s => { if (s.body?.idempotencyKey === "A1") await flight.wait; return { status: 201, body: { id: "x" } }; });
    const round = syncVisits();
    await vi.waitFor(() => expect(b.posts("/api/visits")).toHaveLength(1));
    markAccount("rep-b"); // another tab signed in as someone else
    flight.open();
    expect(await round).toMatchObject({ synced: 1, stopped: "account" });
    expect(b.posts("/api/visits").map(s => s.body?.idempotencyKey)).toEqual(["A1"]);
    expect(keys(b, QUEUE_KEY)).toEqual(["A2"]);
  });
  it("the server says the session is another account's (409 account_mismatch): the item stays and the round stops", async () => {
    b.storage.map.set(QUEUE_KEY, JSON.stringify([visit("A1", "rep-a"), visit("A2", "rep-a")]));
    b.signIn("rep-a");
    b.answer(() => ({ status: 409, body: { error: "الجلسة الحالية لحساب آخر", code: "account_mismatch" } }));
    const { syncVisits, failedVisits } = await import("../src/lib/visit-sync");
    expect(await syncVisits()).toMatchObject({ synced: 0, failed: 0, stopped: "account" });
    expect(keys(b, QUEUE_KEY)).toEqual(["A1", "A2"]);
    expect(failedVisits()).toEqual([]);
  });
  it("a new check-in and a new visit carry the account that saved them", async () => {
    b.signIn("rep-a", "مندوب أ");
    const { queueCheckin } = await import("../src/lib/checkin-sync");
    const { queueVisit } = await import("../src/lib/visit-sync");
    await queueCheckin({ doctorId: "d", clientKey: "k" }, new Date(at), "د");
    await queueVisit({ doctorId: "d", idempotencyKey: "v" }, new Date(at), "د");
    expect(b.storage.list<QueuedVisit>(CHECKIN_QUEUE_KEY)[0]).toMatchObject({ owner: "rep-a", ownerName: "مندوب أ" });
    expect(b.storage.list<QueuedVisit>(QUEUE_KEY)[0]).toMatchObject({ owner: "rep-a", ownerName: "مندوب أ" });
  });
});
