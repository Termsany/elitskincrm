import { describe, expect, it } from "vitest";
import { classifyOfflineResponse, ensureIdempotencyKey, flushVisits, queuedVisit, rejectionReason, SESSION_EXPIRED, type QueuedVisit } from "../src/lib/idempotency-queue";

describe("offline visit queue safety", () => {
  it("retries transient failures, stops on an expired session, quarantines other client errors", () => {
    expect(classifyOfflineResponse(201)).toBe("success");
    expect(classifyOfflineResponse(408)).toBe("retry");
    expect(classifyOfflineResponse(429)).toBe("retry");
    expect(classifyOfflineResponse(401)).toBe("auth");
    expect(classifyOfflineResponse(200, true)).toBe("auth"); // redirected to the login page
    expect(classifyOfflineResponse(400)).toBe("quarantine");
    expect(classifyOfflineResponse(422)).toBe("quarantine");
    expect(classifyOfflineResponse(500)).toBe("retry");
  });
  it("keeps an existing key and creates one only for new payloads", () => {
    const make = () => "new-key";
    expect(ensureIdempotencyKey({ idempotencyKey: "old-key" }, make).idempotencyKey).toBe("old-key");
    expect(ensureIdempotencyKey({ doctorId: "d" }, make).idempotencyKey).toBe("new-key");
  });
  it("stamps the visit with the time it was queued", () => {
    const q = queuedVisit({ doctorId: "d" }, new Date("2026-12-01T08:30:00Z"), "د. أحمد");
    expect(q.payload.visitedAt).toBe("2026-12-01T08:30:00.000Z");
    expect(q.at).toBe("2026-12-01T08:30:00.000Z");
    expect(q.doctor).toBe("د. أحمد");
  });
  it("reads the server's reason", () => {
    expect(rejectionReason(401, null)).toBe(SESSION_EXPIRED);
    expect(rejectionReason(400, { error: "لا يمكن تسجيل زيارة أقدم من 7 أيام" })).toBe("لا يمكن تسجيل زيارة أقدم من 7 أيام");
    expect(rejectionReason(400, { error: { fieldErrors: {} } })).toBe("رفض الخادم بيانات الزيارة");
  });
});

describe("flushVisits", () => {
  const item = (id: string, at = "2026-12-01T08:00:00.000Z"): QueuedVisit => ({ payload: { doctorId: id, visitedAt: at }, at });
  it("counts only real successes and moves refused visits to the failed list", async () => {
    const codes: Record<string, number> = { a: 201, b: 400, c: 201 };
    const r = await flushVisits([item("a"), item("b"), item("c")], async p => ({ status: codes[String(p.doctorId)], body: { error: "مرفوض" } }));
    expect(r.synced).toBe(2);
    expect(r.failed.map(f => [f.payload.doctorId, f.status, f.reason])).toEqual([["b", 400, "مرفوض"]]);
    expect(r.remaining).toEqual([]);
    expect(r.stopped).toBeNull();
  });
  it("stops on an expired session and keeps it and the rest in the queue", async () => {
    const codes: Record<string, number> = { a: 201, b: 401, c: 201 };
    const r = await flushVisits([item("a"), item("b"), item("c")], async p => ({ status: codes[String(p.doctorId)] }));
    expect(r.synced).toBe(1);
    expect(r.failed).toEqual([]);
    expect(r.remaining.map(x => x.payload.doctorId)).toEqual(["b", "c"]);
    expect(r.stopped).toBe("auth");
  });
  it("stops on a network error or a server error", async () => {
    const r1 = await flushVisits([item("a")], async () => { throw new TypeError("Failed to fetch"); });
    expect(r1).toMatchObject({ synced: 0, stopped: "retry" }); expect(r1.remaining).toHaveLength(1);
    const r2 = await flushVisits([item("a"), item("b")], async () => ({ status: 503 }));
    expect(r2.remaining).toHaveLength(2);
  });
  it("adds visitedAt from `at` for visits queued by the older version", async () => {
    const sent: unknown[] = [];
    await flushVisits([{ payload: { doctorId: "a" }, at: "2026-12-02T09:00:00.000Z" }], async p => { sent.push(p.visitedAt); return { status: 201 }; });
    expect(sent).toEqual(["2026-12-02T09:00:00.000Z"]);
  });
});
