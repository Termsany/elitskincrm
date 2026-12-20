import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";

const session = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => session.user }));

import { BACKUP_MAX_AGE_H, SPIKE_MIN, backupLate, backupMessage, digestItems, digestMessage, groupHash, routeOf, scrub, type ErrorGroup } from "@/lib/app-health-core";
import { DAILY_KINDS, kindDef } from "@/lib/notifications/registry";
import { GET as systemWatch } from "@/app/api/admin/system-watch/route";
import SystemHealthPage from "@/app/admin/system/page";
import { HEALTH_FAILS_TO_ALERT, SCHEDULED_JOBS, appHealthy, nextHealthState, sendAppDown } from "../scripts/plan-reminder-worker.mjs";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

describe("error messages are stored without secrets or personal data", () => {
  it("masks credentials, tokens, e-mails, phone numbers, ids and PostgreSQL values", () => {
    expect(scrub("connect failed postgres://elite_crm:S3cret!pw@db:5432/elite_crm")).toBe("connect failed postgres://***@db:5432/elite_crm");
    expect(scrub("upstream said Authorization: Bearer abc.def-ghi")).toBe("upstream said Authorization: Bearer ***");
    expect(scrub('bad config {"password": "hunter2", api_key=sk-123}')).toBe('bad config {"password": ***, api_key=***}');
    expect(scrub("no user sara.k@eliteskinsa.com with phone +966 55 123 4567")).toBe("no user <email> with phone <number>");
    expect(scrub("doctor 3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e not found")).toBe("doctor <id> not found");
    expect(scrub("token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig rejected")).toBe("token <jwt> rejected");
    expect(scrub("key AKIAABCDEFGHIJKLMNOPQRSTUVWXYZ012345 leaked")).toBe("key <secret> leaked");
    expect(scrub('duplicate key value violates unique constraint "doctors_key" Key (name, phone)=(Sara, 0501)')).toBe('duplicate key value violates unique constraint "doctors_key" Key (name, phone)=(…)');
    expect(scrub('invalid input syntax for type uuid: "Sara Ahmed"')).toBe('invalid input syntax for type uuid: "…"');
  });
  it("keeps the first line only (no stack, no body) and never stores an empty message", () => {
    expect(scrub("boom\n    at handler (route.ts:12)\n{\"body\":1}")).toBe("boom");
    expect(scrub("")).toBe("خطأ دون رسالة");
    expect(scrub("تعذر ".repeat(100))).toHaveLength(300);
  });
});

describe("grouping", () => {
  it("a route keeps its shape: no query, ids and numbers as placeholders", () => {
    expect(routeOf("/api/doctors/3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e/visits?from=2026-01-01")).toBe("/api/doctors/<id>/visits");
    expect(routeOf("/api/requests/42")).toBe("/api/requests/<n>");
    expect(routeOf("/verify/AbCdEfGhIjKlMnOpQrStUv")).toBe("/verify/<token>");
  });
  it("the same failure with different numbers is one group; another route or kind is another", () => {
    const h = groupHash("error", "GET", "/api/x", "timeout after 5000ms");
    expect(groupHash("error", "GET", "/api/x", "timeout after 3100ms")).toBe(h);
    expect(groupHash("error", "GET", "/api/y", "timeout after 5000ms")).not.toBe(h);
    expect(groupHash("slow", "GET", "/api/x", "timeout after 5000ms")).not.toBe(h);
  });
});

describe("the owner's daily digest", () => {
  const g = (hash: string, count: number, reported_count: number): ErrorGroup => ({ hash, route: `/api/${hash}`, method: "GET", message: `fail ${hash}`, count, reported_count });
  it("goes out only for new groups and spikes", () => {
    expect(SPIKE_MIN).toBe(10);
    const items = digestItems([g("new", 3, 0), g("same", 40, 40), g("grew9", 29, 20), g("spike", 24, 12), g("notdouble", 31, 20)]);
    expect(items.map(i => [i.hash, i.fresh, i.added])).toEqual([["new", true, 3], ["spike", false, 12]]);
    expect(digestItems([g("same", 40, 40), g("grew9", 29, 20)])).toEqual([]);
  });
  it("one message: a headline with the count, a line per group, then the slow routes", () => {
    const msg = digestMessage(digestItems([g("a", 1, 0), g("b", 30, 12)]), 3);
    expect(msg.split("\n")).toEqual([
      "خطآن في البرنامج يحتاجان إلى مراجعة",
      "GET /api/a: fail a (جديد، مرة واحدة)",
      "GET /api/b: fail b (تكرر 18 مرة منذ آخر تنبيه)",
      "طلبات بطيئة خلال آخر يوم: 3 مسارات",
    ]);
    const many = digestMessage(digestItems(Array.from({ length: 7 }, (_, i) => g(`e${i}`, 2, 0))), 0).split("\n");
    expect(many[0]).toBe("7 أخطاء في البرنامج تحتاج إلى مراجعة");
    expect(many).toHaveLength(7);
    expect(many[6]).toBe("و2 غيرها في صفحة صحة النظام");
  });
  it("is a daily owner-only kind titled «أخطاء في البرنامج», and the late backup is daily too", () => {
    expect(kindDef("app_errors").title).toBe("أخطاء في البرنامج");
    expect(DAILY_KINDS).toEqual(expect.arrayContaining(["app_errors", "backup_stale"]));
    expect(DAILY_KINDS).not.toContain("app_down");
    for (const k of ["app_errors", "backup_stale", "app_down"]) expect(kindDef(k).link({ kind: k })).toBe("/admin/system");
  });
});

describe("backup freshness", () => {
  const now = new Date("2026-12-08T09:10:00Z"), hoursAgo = (h: number) => new Date(now.getTime() - h * 36e5);
  it("a daily backup is late after 26 hours", () => {
    expect(BACKUP_MAX_AGE_H).toBe(26);
    expect(backupLate(hoursAgo(25), hoursAgo(500), now)).toBeNull();
    expect(backupLate(hoursAgo(26), hoursAgo(500), now)).toBeNull();
    expect(backupLate(hoursAgo(27), hoursAgo(500), now)).toBe(27);
  });
  it("never reported: late only once the monitor has waited 26 hours for the first report", () => {
    expect(backupLate(null, hoursAgo(10), now)).toBeNull();
    expect(backupLate(null, hoursAgo(30), now)).toBe(30);
    expect(backupMessage([{ kind: "backup_daily", hours: 30, never: false }, { kind: "backup_uploads", hours: 40, never: true }]).split("\n")).toEqual([
      "آخر نسخة احتياطية لـقاعدة البيانات قبل 30 ساعة",
      "لم تصل أي نسخة احتياطية لـالملفات المرفوعة منذ 40 ساعة من بدء المراقبة",
      "تحقق من مهمة النسخ الاحتياطي اليومية على الخادم",
    ]);
  });
});

describe("the reminder worker watches the app", () => {
  it("runs the system watch every day and the route is a cron path", async () => {
    expect(SCHEDULED_JOBS.find((j: { job: string }) => j.job === "system_watch")).toMatchObject({ path: "/api/admin/system-watch", at: [9, 10] });
    const proxy = readFileSync(path.resolve(__dirname, "../src/proxy.ts"), "utf8");
    expect(proxy.match(/const CRON_PATHS = \[([^\]]*)\]/)![1]).toContain('"/api/admin/system-watch"');
    expect((await systemWatch(new Request("http://x/api/admin/system-watch"))).status).toBe(403);
  });
  it("tells the owner once per outage, at the 5th failed health check in a row", () => {
    expect(HEALTH_FAILS_TO_ALERT).toBe(5);
    let s = { fails: 0, since: null as Date | null, alerted: false }, alerts = 0;
    const t0 = new Date("2026-12-08T10:00:00Z");
    for (let i = 0; i < 8; i++) { const n = nextHealthState(s, false, new Date(t0.getTime() + i * 6e4)); alerts += Number(n.alert); s = n; if (i === 3) expect(alerts).toBe(0); }
    expect(alerts).toBe(1);
    expect(s.since).toEqual(t0);
    s = nextHealthState(s, true);
    expect(s).toMatchObject({ fails: 0, alerted: false });
    for (let i = 0; i < 5; i++) { const n = nextHealthState(s, false); alerts += Number(n.alert); s = n; }
    expect(alerts).toBe(2);
  });
  it("a health check fails on an error answer, a body without ok, or no answer", async () => {
    const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await appHealthy({ baseUrl: "http://app", fetchImpl: answer(200, { ok: true, db: "up" }) })).toBe(true);
    expect(await appHealthy({ baseUrl: "http://app", fetchImpl: answer(503, { ok: false }) })).toBe(false);
    expect(await appHealthy({ baseUrl: "http://app", fetchImpl: answer(200, {}) })).toBe(false);
    expect(await appHealthy({ baseUrl: "http://app", fetchImpl: (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch })).toBe(false);
  });
  it("the notice goes to the active owners, at most one in 6 hours", async () => {
    const calls: Array<[string, unknown[]]> = [];
    const db = { query: async (sql: string, params: unknown[] = []) => { calls.push([sql, params]); return { rows: [], rowCount: 1 }; } };
    expect(await sendAppDown(5, new Date("2026-12-08T10:03:00Z"), db)).toBe(1);
    expect(calls[0][0]).toMatch(/'app_down'[\s\S]*role::text='admin' AND u\.active[\s\S]*interval '6 hours'/);
    expect(calls[0][1]).toEqual(["لم يستجب البرنامج لفحص الصحة 5 مرات متتالية منذ الساعة 13:03 بتوقيت الرياض. تحقق من الخادم."]);
  });
});

describe("«صحة النظام» is the owner's only", () => {
  it("a rep and the sales manager are sent home", async () => {
    for (const u of [{ id: "r", role: "sales_rep" }, { id: "m", role: "admin", manager: true }]) {
      session.user = u;
      await expect(SystemHealthPage()).rejects.toMatchObject({ digest: expect.stringContaining(";/;") });
    }
    session.user = null;
    await expect(SystemHealthPage()).rejects.toMatchObject({ digest: expect.stringContaining(";/login;") });
  });
});

// Against a disposable test database only (tests/helpers/test-db.ts decides; never a shared or production one).
const LOCAL = TEST_DB.ok;
describe.skipIf(!LOCAL)(`recording and the daily watch (test database)${dbSkipNote}`, async () => {
  const { query } = await import("@/lib/db");
  const { captureError, runSystemWatch, systemHealth, watchSlowRequests } = await import("@/lib/app-health");
  const DAY1 = "2099-01-01", DAY2 = "2099-01-02", DAY3 = "2099-01-03";
  const clean = async () => {
    await query("DELETE FROM app_errors");
    await query("DELETE FROM ops_runs");
    await query("DELETE FROM task_notifications WHERE kind IN ('app_errors','backup_stale') AND notification_date >= '2099-01-01'");
  };
  beforeAll(clean);
  afterAll(clean);

  it("groups errors that differ only by an id, with the message scrubbed", async () => {
    await captureError(new Error("doctor 3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e: password=abc"), "/api/doctors/3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e", "GET");
    await captureError(new Error("doctor 11111111-2222-4333-8444-555555555555: password=xyz"), "/api/doctors/11111111-2222-4333-8444-555555555555", "GET");
    await captureError(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/;307;" }), "/admin", "GET");
    await captureError(new Error("render failed"), "/doctors/abc", "GET", "/doctors/[id]");
    const rows = (await query("SELECT route, message, count FROM app_errors WHERE kind='error' ORDER BY route")).rows;
    expect(rows).toEqual([
      { route: "/api/doctors/<id>", message: "doctor <id>: password=***", count: 2 },
      { route: "/doctors/[id]", message: "render failed", count: 1 },
    ]);
  });

  it("records a slow JSON answer, not a fast one, a scheduled job or a stream", async () => {
    watchSlowRequests();
    const server = http.createServer((req, res) => {
      const delay = req.url?.includes("slow") ? 3100 : 0;
      setTimeout(() => { res.setHeader("content-type", req.url?.includes("stream") ? "text/plain" : "application/json"); res.end("{}"); }, delay);
    });
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port, call = (p: string, auth?: string) => fetch(`http://127.0.0.1:${port}${p}`, { headers: auth ? { authorization: auth } : {} }).then(r => r.text());
    await Promise.all([call("/api/slow/42"), call("/api/fast"), call("/api/slow-stream"), call("/api/slow-job", "Bearer x")]);
    await new Promise(r => setTimeout(r, 200));
    server.close();
    const rows = (await query("SELECT route, method, count, max_ms FROM app_errors WHERE kind='slow'")).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ route: "/api/slow/<n>", method: "GET", count: 1 });
    expect(rows[0].max_ms).toBeGreaterThanOrEqual(3000);
  }, 10_000);

  it("sends one digest for the new groups, then nothing until they spike", async () => {
    await query("INSERT INTO ops_runs(kind, ok, detail, at) VALUES('backup_daily', true, 'a.sql.gz', now() - interval '2 hours'), ('backup_uploads', true, 'u.tar.gz', now() - interval '3 hours')");
    expect(await runSystemWatch(DAY1)).toEqual({ errors: 2, late_backups: [] });
    const n = (await query("SELECT message FROM task_notifications WHERE kind='app_errors' AND notification_date=$1", [DAY1])).rows;
    expect(n.length).toBeGreaterThan(0);
    expect(n[0].message.split("\n")[0]).toBe("خطآن في البرنامج يحتاجان إلى مراجعة");
    expect(await runSystemWatch(DAY2)).toEqual({ errors: 0, late_backups: [] });
    await query("UPDATE app_errors SET count = count + 12 WHERE route='/doctors/[id]'");
    expect((await runSystemWatch(DAY3)).errors).toBe(1);
  });

  it("warns when the daily backup is late, and the page shows the last runs", async () => {
    await query("UPDATE ops_runs SET at = now() - interval '30 hours' WHERE kind='backup_daily'");
    await query("INSERT INTO ops_runs(kind, ok, detail, at) VALUES('deploy', true, 'abcdef1234', now() - interval '1 hour'), ('deploy', false, 'bad1234: build failed', now() - interval '2 hours')");
    expect((await runSystemWatch(DAY2)).late_backups).toEqual(["backup_daily"]);
    const m = (await query("SELECT message FROM task_notifications WHERE kind='backup_stale' AND notification_date=$1", [DAY2])).rows[0].message;
    expect(m.split("\n")[0]).toBe("آخر نسخة احتياطية لـقاعدة البيانات قبل 30 ساعة");
    const h = await systemHealth();
    expect(h.deploy?.detail).toBe("abcdef1234");
    expect(h.deployFailed).toBeNull(); // the later deploy succeeded
    expect(h.backups.find(b => b.kind === "backup_daily")?.run?.hours).toBe(30);
    expect(h.errors).toHaveLength(2);
    expect(h.slow).toHaveLength(1);
  });
});
