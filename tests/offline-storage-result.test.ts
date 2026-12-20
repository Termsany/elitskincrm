import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fakeBrowser } from "./helpers/browser-fakes";
import { CHECKIN_QUEUE_KEY, QUEUE_KEY } from "../src/lib/idempotency-queue";

/** Item 1: saving on the device must report whether it really saved (storage full, blocked, or holding unreadable data). */
const DOCTOR = "11111111-1111-4111-8111-111111111111";
const at = new Date("2026-12-20T08:30:00.000Z");
let b: ReturnType<typeof fakeBrowser>;
beforeEach(() => { vi.resetModules(); b = fakeBrowser(); b.signIn("rep-a", "مندوب أ"); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("check-in saved on the device", () => {
  it("storage full (QuotaExceededError): the save reports the failure and nothing is announced as saved", async () => {
    const { queueCheckin, queuedCheckins } = await import("../src/lib/checkin-sync");
    b.storage.mode = "full";
    const r = await queueCheckin({ doctorId: DOCTOR, clientKey: "k-1" }, at, "د. سارة");
    expect(r).toEqual({ ok: false, reason: "full" });
    expect(queuedCheckins()).toHaveLength(0);
  });
  it("storage blocked (throws on access): the save reports it", async () => {
    const { queueCheckin } = await import("../src/lib/checkin-sync");
    b.storage.mode = "blocked";
    expect(await queueCheckin({ doctorId: DOCTOR, clientKey: "k-1" }, at, "د. سارة")).toEqual({ ok: false, reason: "blocked" });
  });
  it("a retry after the failure keeps the same key and the first time", async () => {
    const { queueCheckin, queuedCheckins } = await import("../src/lib/checkin-sync");
    b.storage.mode = "full";
    await queueCheckin({ doctorId: DOCTOR, clientKey: "k-1" }, at, "د. سارة");
    b.storage.mode = "ok";
    expect(await queueCheckin({ doctorId: DOCTOR, clientKey: "k-1" }, at, "د. سارة")).toEqual({ ok: true });
    expect(await queueCheckin({ doctorId: DOCTOR, clientKey: "k-1" }, at, "د. سارة")).toEqual({ ok: true }); // a second tap does not add a second copy
    expect(queuedCheckins().map(x => [x.payload.clientKey, x.payload.checkedInAt, x.owner])).toEqual([["k-1", at.toISOString(), "rep-a"]]);
  });
  it("corrupted stored JSON is set aside, not overwritten, and the new check-in is saved", async () => {
    const { queueCheckin, queuedCheckins } = await import("../src/lib/checkin-sync");
    const { unreadableCopies } = await import("../src/lib/offline-store");
    b.storage.map.set(CHECKIN_QUEUE_KEY, '[{"payload":{"doctorId":"x","clientKey":"old"},"at":"2026-12-19T0');
    expect(await queueCheckin({ doctorId: DOCTOR, clientKey: "k-2" }, at, "د. سارة")).toEqual({ ok: true });
    expect(queuedCheckins().map(x => x.payload.clientKey)).toEqual(["k-2"]);
    const kept = unreadableCopies();
    expect(kept).toHaveLength(1);
    expect(b.storage.map.get(kept[0])).toContain('"clientKey":"old"');
  });
  it("corrupted data that cannot be set aside (storage full) is left untouched and the save fails", async () => {
    const { queueCheckin } = await import("../src/lib/checkin-sync");
    const raw = '{"not":"a list"}';
    b.storage.map.set(CHECKIN_QUEUE_KEY, raw); b.storage.mode = "full";
    expect(await queueCheckin({ doctorId: DOCTOR, clientKey: "k-3" }, at, "د. سارة")).toMatchObject({ ok: false });
    expect(b.storage.map.get(CHECKIN_QUEUE_KEY)).toBe(raw);
  });
});

describe("visit saved on the device", () => {
  const payload = { doctorId: DOCTOR, notes: "زيارة تجريبية للاختبار", status: "completed", idempotencyKey: "v-1", sampleItems: [{ productId: "p", quantity: 2, purpose: "trial" }] };
  it("full or blocked storage is reported; the retry keeps the key and the time", async () => {
    const { queueVisit, queuedVisits } = await import("../src/lib/visit-sync");
    b.storage.mode = "full";
    expect(await queueVisit(payload, at, "د. سارة")).toEqual({ ok: false, reason: "full" });
    b.storage.mode = "blocked";
    expect(await queueVisit(payload, at, "د. سارة")).toEqual({ ok: false, reason: "blocked" });
    b.storage.mode = "ok";
    expect(await queueVisit(payload, at, "د. سارة")).toEqual({ ok: true });
    expect(queuedVisits().map(x => [x.payload.idempotencyKey, x.payload.visitedAt, x.owner])).toEqual([["v-1", at.toISOString(), "rep-a"]]);
  });
  it("one broken entry among good ones is set aside and the good ones stay", async () => {
    const { queuedVisits } = await import("../src/lib/visit-sync");
    const { unreadableCopies } = await import("../src/lib/offline-store");
    b.storage.map.set(QUEUE_KEY, JSON.stringify([{ payload: { doctorId: DOCTOR, idempotencyKey: "good" }, at: at.toISOString(), owner: "rep-a" }, "oops", { at: 5 }]));
    expect(queuedVisits().map(x => x.payload.idempotencyKey)).toEqual(["good"]);
    expect(unreadableCopies()).toHaveLength(1);
  });
  it("the probe tells the form up front that the device cannot keep a visit", async () => {
    const { probeStorage } = await import("../src/lib/offline-store");
    expect(probeStorage()).toEqual({ ok: true });
    b.storage.mode = "full"; expect(probeStorage()).toEqual({ ok: false, reason: "full" });
    b.storage.mode = "blocked"; expect(probeStorage()).toEqual({ ok: false, reason: "blocked" });
  });
});

describe("the screens announce a local save only after it succeeded", () => {
  const card = readFileSync("src/app/CheckinCard.tsx", "utf8"), form = readFileSync("src/app/visits/new/NewVisitClient.tsx", "utf8");
  it("check-in card: the toast depends on the save result and a failed save can be retried", () => {
    expect(card).toMatch(/const saved = await queueCheckin\(/);
    expect(card).toMatch(/if \(saved\.ok\)/);
    expect(card).toMatch(/retryUnsaved/);
  });
  it("visit form: no direct localStorage writes, and the message depends on the save result", () => {
    expect(form).not.toMatch(/localStorage\.setItem/);
    expect(form).toMatch(/const saved = await queueVisit\(/);
    expect(form).toMatch(/if \(!saved\.ok\)/);
  });
});
