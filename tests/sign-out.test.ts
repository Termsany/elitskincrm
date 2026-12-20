import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fakeBrowser } from "./helpers/browser-fakes";
import { QUEUE_KEY, type QueuedVisit } from "../src/lib/idempotency-queue";

/** Item 4: the session is shown as ended only when the server ended it; cleaning this device does not depend on the network. */
const at = "2026-12-20T08:30:00.000Z";
const visit = (key: string, owner: string): QueuedVisit => ({ payload: { doctorId: `doc-${key}`, idempotencyKey: key, visitedAt: at }, at, owner });
let b: ReturnType<typeof fakeBrowser>;
beforeEach(() => { vi.resetModules(); b = fakeBrowser(); b.signIn("rep-a", "مندوب أ"); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("signOut", () => {
  it("server ended the session: reported as ended, nothing pending", async () => {
    const { signOut } = await import("../src/lib/sign-out");
    b.answer(() => ({ status: 200, body: { ok: true } }));
    expect(await signOut()).toMatchObject({ serverEnded: true, localCleared: true });
    expect(b.storage.map.has("elite_signout_pending")).toBe(false);
  });
  it("no connection: this device is cleaned, and the result says the server session was not ended", async () => {
    const { signOut } = await import("../src/lib/sign-out");
    b.storage.map.set("elite_account", "rep-a"); b.storage.map.set("elite_offline_warm_at", "1"); b.storage.map.set("elite_offline_framed", "{}");
    b.answer(() => new TypeError("Failed to fetch"));
    const r = await signOut();
    expect(r).toMatchObject({ serverEnded: false, localCleared: true });
    expect(b.storage.map.has("elite_signout_pending")).toBe(true);
    expect(b.storage.map.has("elite_account")).toBe(false);
    expect(b.storage.map.has("elite_offline_warm_at")).toBe(false);
  });
  it("the server answered with an error (500): not shown as ended", async () => {
    const { signOut } = await import("../src/lib/sign-out");
    b.answer(() => ({ status: 500 }));
    expect(await signOut()).toMatchObject({ serverEnded: false });
    expect(b.storage.map.has("elite_signout_pending")).toBe(true);
  });
  it("the pending sign-out is finished when the connection is back", async () => {
    const { signOut, finishPendingSignOut, signOutPending } = await import("../src/lib/sign-out");
    b.answer(() => new TypeError("Failed to fetch"));
    await signOut();
    expect(signOutPending()).toBe(true);
    expect(await finishPendingSignOut()).toBe(false); // still offline
    b.answer(() => ({ status: 200, body: { ok: true } }));
    expect(await finishPendingSignOut()).toBe(true);
    expect(signOutPending()).toBe(false);
  });
  it("two reps, one iPad, the connection drops at sign-out: A's unsent visit is kept and never sent as B", async () => {
    b.storage.map.set(QUEUE_KEY, JSON.stringify([visit("A1", "rep-a")]));
    const { signOut, signedIn } = await import("../src/lib/sign-out");
    const { syncVisits, visitQueueState, queueVisit } = await import("../src/lib/visit-sync");
    // A signs out with no connection
    b.answer(() => new TypeError("Failed to fetch"));
    expect((await signOut()).serverEnded).toBe(false);
    // while the sign-out is pending nothing is sent from this device, even if a page of A is still open and the network returns
    b.answer(() => ({ status: 201, body: { id: "x" } }));
    expect(await syncVisits()).toMatchObject({ synced: 0, stopped: "account" });
    expect(b.posts("/api/visits")).toEqual([]);
    // B signs in (the login page reports it), saves a visit offline, then the connection returns
    signedIn(); b.signIn("rep-b", "مندوب ب");
    await queueVisit({ doctorId: "doc-b", idempotencyKey: "B1" }, new Date(at), "د");
    expect(await syncVisits()).toMatchObject({ synced: 1 });
    expect(b.posts("/api/visits").map(s => [s.body?.idempotencyKey, s.account])).toEqual([["B1", "rep-b"]]);
    expect(b.storage.list<QueuedVisit>(QUEUE_KEY).map(x => [x.payload.idempotencyKey, x.owner])).toEqual([["A1", "rep-a"]]);
    expect(visitQueueState().others).toHaveLength(1);
  });
  it("the menus warn when the server session could not be ended, instead of going to the login page as if it had", () => {
    for (const f of ["src/components/TopBar.tsx", "src/components/MobileNav.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toMatch(/serverEnded/);
      expect(src, f).not.toMatch(/finally\s*\{\s*router\.replace\("\/login"\)/);
    }
  });
});
