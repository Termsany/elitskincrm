import { describe, expect, it, vi } from "vitest";
import { CLAIM_SQL, dispatchPending, isPushEndpoint, payloadFor, pushSubscribeSchema, pushUnsubscribeSchema, sendPushes, shouldDeliver, type PushSender } from "@/lib/push";
import { syncNeedsAlert } from "@/lib/daftra-schedule";

const KEYS = { publicKey: "pub", privateKey: "priv" };
const P256 = "B" + "A".repeat(86);
const AUTH = "abcdefghijklmnopqrstuv";

describe("push subscription validation", () => {
  it("accepts the browser push services over https", () => {
    for (const endpoint of ["https://fcm.googleapis.com/fcm/send/abc", "https://web.push.apple.com/QH1", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=1"])
      expect(pushSubscribeSchema.safeParse({ endpoint, expirationTime: null, keys: { p256dh: P256, auth: AUTH } }).success).toBe(true);
  });
  it("refuses http, other hosts, credentials, ports and malformed keys", () => {
    for (const endpoint of ["http://fcm.googleapis.com/fcm/send/abc", "https://app:3100/api/x", "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x",
      "https://user:pw@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "javascript:alert(1)", "not a url"])
      expect(isPushEndpoint(endpoint)).toBe(false);
    expect(pushSubscribeSchema.safeParse({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "short", auth: AUTH } }).success).toBe(false);
    expect(pushSubscribeSchema.safeParse({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: P256, auth: "a+b/c==" + "x".repeat(12) } }).success).toBe(false);
    expect(pushSubscribeSchema.safeParse({ endpoint: "https://fcm.googleapis.com/x" }).success).toBe(false);
    expect(pushUnsubscribeSchema.safeParse({ endpoint: "https://fcm.googleapis.com/x" }).success).toBe(true);
    expect(pushUnsubscribeSchema.safeParse({ endpoint: "https://localhost/x" }).success).toBe(false);
  });
});

describe("push payload", () => {
  const base = { id: "n1", task_id: null, plan_id: null, entity_id: null };
  it("takes the title from the registry, one phone notification per row, and a safe in-app link", () => {
    const p = payloadFor({ ...base, kind: "plan_pending", message: "خطة جديدة", action_url: "https://evil.com", plan_id: "p1", role: "admin" });
    expect(p).toEqual({ title: "خطة بانتظار اعتمادك", body: "خطة جديدة", url: "/plans?planId=p1", tag: "n-n1", id: "n1" });
    expect(payloadFor({ ...base, id: "n2", kind: "plan_pending", message: "x", action_url: null, role: "admin" }).tag).toBe("n-n2");
    expect(payloadFor({ ...base, kind: "service_request_updated", message: "x", action_url: "/requests?id=1", role: "sales_rep" }).url).toBe("/requests?id=1");
    expect(payloadFor({ ...base, kind: "plan_comment", message: "م".repeat(500), action_url: null, role: "sales_rep" }).body.length).toBe(300);
    expect(payloadFor({ ...base, kind: "retired_kind", message: "x", action_url: null, role: "sales_rep" })).toMatchObject({ title: "إشعار", url: "/" });
  });
  it("shows only the title on the lock screen for money, HR and sales figures", () => {
    for (const kind of ["expense_pending", "sales_pace", "service_request_created", "password_reset_request"])
      expect(payloadFor({ ...base, kind, message: "أحمد سجّل مصروفًا بقيمة 900 ريال", action_url: null, role: "admin" }).body).toBe("");
  });
});

describe("which claimed rows still go to the phone", () => {
  const now = Date.parse("2026-12-05T10:00:00Z"), ago = (min: number) => new Date(now - min * 60000).toISOString();
  const r = (kind: string, minutes: number, extra = {}) => ({ kind, active: true, is_read: false, due_at: ago(minutes), ...extra });
  it("delivers within 12 hours, so a short worker outage loses nothing, and drops stale ones", () => {
    expect(shouldDeliver(r("plan_pending", 5 * 60), now)).toBe(true);
    expect(shouldDeliver(r("plan_pending", 13 * 60), now)).toBe(false);
  });
  it("a reminder for an appointment is useless once its time has passed", () => {
    expect(shouldDeliver(r("calendar_15m", 10), now)).toBe(true);
    expect(shouldDeliver(r("calendar_15m", 20), now)).toBe(false);
    expect(shouldDeliver(r("calendar_1h", 50), now)).toBe(true);
  });
  it("skips read rows, inactive users and bell-only kinds", () => {
    expect(shouldDeliver(r("plan_pending", 1, { is_read: true }), now)).toBe(false);
    expect(shouldDeliver(r("plan_pending", 1, { active: false }), now)).toBe(false);
    expect(shouldDeliver(r("smart_daily", 1), now)).toBe(false);
  });
});

function fakeDb(claimed: Record<string, unknown>[], subs: Record<string, unknown>[]) {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const db = {
    calls,
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (sql === CLAIM_SQL) return { rows: claimed, rowCount: claimed.length };
      if (sql.startsWith("SELECT id, user_id, endpoint")) return { rows: subs, rowCount: subs.length };
      return { rows: [], rowCount: 0 };
    }),
  };
  return db;
}
const row = (id: string, user_id: string, deliver = true, kind = "assigned") => ({ id, user_id, kind, message: `m-${id}`, action_url: null, task_id: "t", plan_id: null, entity_id: null,
  role: "sales_rep", active: true, is_read: !deliver, due_at: new Date().toISOString() });
const sub = (id: string, user_id: string) => ({ id, user_id, endpoint: `https://fcm.googleapis.com/${id}`, p256dh: P256, auth: AUTH });

describe("push dispatch", () => {
  it("claims and marks in one statement: pending, not snoozed, oldest first, skip locked", () => {
    expect(CLAIM_SQL).toMatch(/pushed_at IS NULL AND \(snoozed_until IS NULL OR snoozed_until <= now\(\)\)\s+ORDER BY created_at LIMIT \$1 FOR UPDATE SKIP LOCKED/);
    expect(CLAIM_SQL).toContain("SET pushed_at = now()");
    expect(CLAIM_SQL).toContain("COALESCE(n.snoozed_until, n.created_at) AS due_at");
  });

  it("sends each deliverable row to every device of its user and skips the rest", async () => {
    const db = fakeDb([row("n1", "u1"), row("n2", "u2"), row("n3", "u1", false)], [sub("s1", "u1"), sub("s2", "u1"), sub("s3", "u2")]);
    const send = vi.fn<PushSender>().mockResolvedValue({});
    const r = await dispatchPending({ db, send, keys: async () => KEYS });
    expect(r).toEqual({ claimed: 3, delivered: 2, sent: 3, failed: 0, removed: 0 });
    expect(send).toHaveBeenCalledTimes(3);
    const [target, payload, opts] = send.mock.calls[0];
    expect(target.endpoint).toBe("https://fcm.googleapis.com/s1");
    expect(JSON.parse(payload)).toMatchObject({ title: "مهمة جديدة", body: "m-n1", url: "/tasks?view=full&task=t", tag: "n-n1" });
    expect(opts).toMatchObject({ TTL: 86400, urgency: "high", vapidDetails: { publicKey: "pub", privateKey: "priv" } });
    expect(db.calls[1].params).toEqual([["u1", "u2"]]);
    expect(db.calls.some(c => c.sql.includes("last_ok_at=now()"))).toBe(true);
  });

  it("does nothing more when no row is deliverable or no device is registered", async () => {
    const send = vi.fn<PushSender>();
    expect(await dispatchPending({ db: fakeDb([row("n1", "u1", false)], []), send, keys: async () => KEYS })).toMatchObject({ claimed: 1, delivered: 0, sent: 0 });
    expect(await dispatchPending({ db: fakeDb([row("n1", "u1")], []), send, keys: async () => KEYS })).toMatchObject({ claimed: 1, delivered: 1, sent: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("deletes subscriptions the push service reports gone (404/410) and counts other failures", async () => {
    const db = fakeDb([], []);
    const send = vi.fn<PushSender>(async (s) => {
      if (s.endpoint.endsWith("gone")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      if (s.endpoint.endsWith("bad")) throw Object.assign(new Error("server"), { statusCode: 500 });
      return {};
    });
    const payload = { title: "t", body: "b", url: "/", tag: "x" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const sleep = vi.fn(async () => {});
    const r = await sendPushes([sub("ok", "u"), sub("gone", "u"), sub("bad", "u")].map(s => ({ sub: s, payload, urgency: "normal" as const })), KEYS, db, send, { delays: [1, 2], sleep });
    spy.mockRestore();
    expect(r).toEqual({ sent: 1, failed: 2, removed: 1 });
    expect(send.mock.calls.filter(c => c[0].endpoint.endsWith("bad"))).toHaveLength(3); // two retries of a server error
    expect(send.mock.calls.filter(c => c[0].endpoint.endsWith("gone"))).toHaveLength(1); // gone is final
    const find = (frag: string) => db.calls.find(c => c.sql.includes(frag));
    expect(find("last_ok_at=now()")?.params).toEqual([["ok"]]);
    expect(find("DELETE FROM push_subscriptions WHERE id = ANY($1::uuid[])")?.params).toEqual([["gone"]]);
    expect(find("fail_count=fail_count+1")?.params).toEqual([["bad"]]);
  });
});

describe("push retries", () => {
  it("a transient failure that recovers counts as sent; a refusal (400) is not retried", async () => {
    const db = fakeDb([], []);
    let tries = 0;
    const send = vi.fn<PushSender>(async (s) => {
      if (s.endpoint.endsWith("flaky") && ++tries < 2) throw Object.assign(new Error("busy"), { statusCode: 503 });
      if (s.endpoint.endsWith("bad")) throw Object.assign(new Error("bad"), { statusCode: 400 });
      return {};
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const payload = { title: "t", body: "", url: "/", tag: "n-1" };
    const r = await sendPushes([sub("flaky", "u"), sub("bad", "u")].map(s => ({ sub: s, payload, urgency: "high" as const })), KEYS, db, send, { delays: [1], sleep: async () => {} });
    spy.mockRestore();
    expect(r).toEqual({ sent: 1, failed: 1, removed: 0 });
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe("daftra sync alert", () => {
  const now = new Date("2026-12-04T12:00:00Z");
  it("alerts when the last run failed or the last success is older than 6 hours", () => {
    expect(syncNeedsAlert({ ok: true, last_ok_at: "2026-12-04T11:00:00Z" }, now)).toBe(false);
    expect(syncNeedsAlert({ ok: false, last_ok_at: "2026-12-04T11:00:00Z" }, now)).toBe(true);
    expect(syncNeedsAlert({ ok: true, last_ok_at: "2026-12-04T05:30:00Z" }, now)).toBe(true);
    expect(syncNeedsAlert({ ok: null, last_ok_at: null }, now)).toBe(true);
    expect(syncNeedsAlert(undefined, now)).toBe(false);
  });
});
