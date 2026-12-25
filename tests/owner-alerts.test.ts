import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { addDays } from "@/lib/fmt";
import { riyadhToday } from "@/lib/riyadh-day";
import { groupAttempts, judge } from "@/lib/sample-core";
import {
  A_UNVISITED_DAYS, aDoctorMessage, aUnvisited, digestUrl, dueAgain, freshInterest, opportunityMessage, sampleNearing, stoppedMessage, type ADoctorRow,
} from "@/lib/owner-alerts-core";
import { notificationText, kindDef, DAILY_KINDS, notificationHref } from "@/lib/notifications/registry";
import { payloadFor } from "@/lib/push";
import { SCHEDULED_JOBS } from "../scripts/plan-reminder-worker.mjs";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

const session = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => session.user }));
vi.mock("@/lib/visit-insights", () => ({ analyzeVisit: async () => undefined }));

const T = "2026-12-08";
const row = (o: Partial<ADoctorRow>): ADoctorRow => ({ id: "d", name: "د. سارة", last_visit: null, added: "2026-01-01", rep_id: "r", rep_name: "خالد", ...o });

describe("A doctor not visited", () => {
  it("is due from exactly 14 days after the last done visit, not at 13", () => {
    expect(A_UNVISITED_DAYS).toBe(14);
    const xs = aUnvisited([row({ id: "d14", last_visit: addDays(T, -14) }), row({ id: "d13", last_visit: addDays(T, -13) })], T);
    expect(xs.map(x => [x.id, x.days])).toEqual([["d14", 14]]);
  });
  it("a doctor never visited counts from the day he was added", () => {
    const xs = aUnvisited([row({ id: "new", added: addDays(T, -3) }), row({ id: "old", added: addDays(T, -20) })], T);
    expect(xs.map(x => x.id)).toEqual(["old"]);
  });
  it("one push titled with the count, the doctors grouped per rep", () => {
    const xs = aUnvisited([row({ id: "1", name: "د. أ", last_visit: addDays(T, -22) }), row({ id: "2", name: "د. ب", last_visit: addDays(T, -14), rep_name: "سارة" }),
      row({ id: "3", name: "د. ج", last_visit: addDays(T, -15) }), row({ id: "4", name: "د. د", rep_name: null, rep_id: null })], T);
    const msg = aDoctorMessage(xs);
    expect(msg.split("\n")).toEqual([
      "4 أطباء A دون زيارة منذ 14 يومًا",
      "خالد: د. أ (22 يومًا)، د. ج (15 يومًا)",
      "سارة: د. ب (14 يومًا)",
      "لم يزره أحد: د. د (لم يُزر بعد)",
    ]);
    expect(aDoctorMessage(xs.slice(0, 1)).split("\n")[0]).toBe("طبيب A دون زيارة منذ 14 يومًا");
    expect(aDoctorMessage(xs.slice(0, 2)).split("\n")[0]).toBe("طبيبان A دون زيارة منذ 14 يومًا");
  });
});

describe("opportunities", () => {
  const a = groupAttempts([{ doctor_id: "d1", day: "2026-11-01", units: 2 }])[0];
  it("a sample nears the end of its 90-day window from day 76 while nothing was bought", () => {
    expect(sampleNearing(judge(a, [], "2027-01-15"), "2027-01-15")).toBe(false); // day 75
    expect(sampleNearing(judge(a, [], "2027-01-16"), "2027-01-16")).toBe(true); // day 76
    expect(sampleNearing(judge(a, [], "2027-01-30"), "2027-01-30")).toBe(true); // day 90, the last day
    expect(sampleNearing(judge(a, [], "2027-01-31"), "2027-01-31")).toBe(false); // lost: the window ended
    expect(sampleNearing(judge(a, [{ day: "2026-11-10", value: 500 }], "2026-11-25"), "2026-11-25")).toBe(false); // converted
    expect(sampleNearing(judge(a, [{ day: "2026-09-10", value: 500 }], "2026-11-25"), "2026-11-25")).toBe(false); // an existing customer
  });
  it("«مهتم» is an opportunity for 7 days, while the clinic does not buy the product", () => {
    const f = (day: string, buys: string[] = []) => ({ pres: [{ day, reaction: "interested" as const }], samples: [], buys });
    expect(freshInterest(f(addDays(T, -7)), T)).toBe(true);
    expect(freshInterest(f(addDays(T, -8)), T)).toBe(false);
    expect(freshInterest(f(addDays(T, -2), [addDays(T, -1)]), T)).toBe(false);
    expect(freshInterest({ pres: [{ day: addDays(T, -1), reaction: "neutral" }], samples: [], buys: [] }, T)).toBe(false);
  });
  it("the digest names each opportunity under the product's rep", () => {
    const msg = opportunityMessage([
      { doctor_id: "d1", doctor: "د. ريم", product_id: "p1", product: "Arche", rep: "خالد", type: "interest", since: addDays(T, -1) },
      { doctor_id: "d2", doctor: "د. علي", product_id: "p2", product: "Gro", rep: "خالد", type: "sample", since: addDays(T, -24), days_left: 6 },
      { doctor_id: "d3", doctor: "د. منى", product_id: "p2", product: "Gro", rep: null, type: "sample", since: addDays(T, -30), days_left: 0 },
    ], T);
    expect(msg.split("\n")).toEqual([
      "3 فرص بيع تحتاج إلى متابعة",
      "خالد: د. ريم مهتم بـ Arche، د. علي: عينة Gro منذ 24 يومًا دون طلب، تبقّى 6 أيام",
      "دون مندوب: د. منى: عينة Gro منذ 30 يومًا دون طلب، تنتهي مهلتها اليوم",
    ]);
  });
});

describe("re-alert window", () => {
  it("an item comes back when its state changes, or after 7 days while it stays the same", () => {
    expect(dueAgain(undefined, "2026-11-20", T)).toBe(true);
    expect(dueAgain({ state: "2026-11-20", on: addDays(T, -6) }, "2026-11-20", T)).toBe(false);
    expect(dueAgain({ state: "2026-11-20", on: addDays(T, -7) }, "2026-11-20", T)).toBe(true);
    expect(dueAgain({ state: "2026-11-20", on: addDays(T, -1) }, "2026-11-24", T)).toBe(true);
    expect(dueAgain({ state: "x", on: T }, "x", T)).toBe(true); // a rerun the same day rebuilds the same digest
    expect(dueAgain({ state: "x", on: addDays(T, -29) }, "x", T, 30)).toBe(false);
  });
});

describe("notices", () => {
  it("the headline is the title on the bell and the phone; title-only kinds keep the rest off the lock screen", () => {
    const msg = aDoctorMessage(aUnvisited([row({ last_visit: addDays(T, -20) })], T));
    expect(notificationText("a_doctor_unvisited", msg)).toEqual({ title: "طبيب A دون زيارة منذ 14 يومًا", body: "خالد: د. سارة (20 يومًا)" });
    const base = { id: "n1", action_url: null, task_id: null, plan_id: null, entity_id: null, role: "admin" };
    expect(payloadFor({ ...base, kind: "a_doctor_unvisited", message: msg })).toMatchObject({ title: "طبيب A دون زيارة منذ 14 يومًا", body: "خالد: د. سارة (20 يومًا)" });
    const stopped = stoppedMessage([{ name: "عيادة النور", rep_name: "خالد", days_since: 75, monthly_avg: 4200 }, { name: "عيادة الشفاء", rep_name: null, days_since: null, monthly_avg: 3100 }]);
    expect(stopped.split("\n")).toEqual(["عميلان توقفا عن الطلب", "خالد: عيادة النور (منذ 75 يومًا، متوسطه 4,200 ر.س شهريًا)", "دون مندوب: عيادة الشفاء (متوسطه 3,100 ر.س شهريًا)"]);
    expect(payloadFor({ ...base, kind: "report_alert", message: stopped })).toMatchObject({ title: "عميلان توقفا عن الطلب", body: "" });
    expect(notificationText("plan_pending", "خطة")).toEqual({ title: kindDef("plan_pending").title, body: "خطة" });
  });
  it("the digests are daily kinds; the competitor alert is not", () => {
    expect(DAILY_KINDS).toEqual(expect.arrayContaining(["a_doctor_unvisited", "sales_opportunity", "report_alert"]));
    expect(DAILY_KINDS).not.toContain("competitor_current");
  });
  it("a notice opens its doctor, or the list of its doctors", () => {
    expect(digestUrl(["a"], "/doctors?q=A")).toBe("/doctors/a");
    expect(digestUrl(["a", "b", "a"], "/doctors?q=A")).toBe("/doctors?ids=a,b");
    expect(digestUrl(Array.from({ length: 41 }, (_, i) => `d${i}`), "/doctors?q=A")).toBe("/doctors?q=A");
    expect(notificationHref({ kind: "a_doctor_unvisited", action_url: "/doctors?ids=a,b" }, "admin")).toBe("/doctors?ids=a,b");
    expect(notificationHref({ kind: "competitor_current", entity_id: "d1" }, "admin")).toBe("/doctors/d1");
  });
});

describe("schedule and endpoint", () => {
  it("runs every morning at 08:05 Riyadh next to the morning summary; the worker's call passes the proxy", () => {
    expect(SCHEDULED_JOBS.find((j: { job: string }) => j.job === "owner_alerts")).toMatchObject({ path: "/api/admin/owner-alerts", at: [8, 5], until: 12 });
    const proxy = readFileSync(path.resolve(__dirname, "../src/proxy.ts"), "utf8");
    expect(proxy.match(/const CRON_PATHS = \[([^\]]*)\]/)![1]).toContain('"/api/admin/owner-alerts"');
  });
  it("GET only with the cron secret, POST only by the owner", async () => {
    const route = await import("@/app/api/admin/owner-alerts/route");
    const prev = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "s3cret";
    try {
      session.user = { id: "u", role: "admin", manager: false };
      expect((await route.GET(new Request("http://x/api/admin/owner-alerts"))).status).toBe(403); // a session is not enough
      expect((await route.GET(new Request("http://x/api/admin/owner-alerts", { headers: { authorization: "Bearer wrong" } }))).status).toBe(403);
      for (const u of [{ id: "m", role: "admin", manager: true }, { id: "m", role: "sales_manager", manager: true }, { id: "r", role: "sales_rep" }]) {
        session.user = u;
        expect((await route.POST()).status, String(u.role)).toBe(403);
      }
      session.user = null;
      expect((await route.POST()).status).toBe(401);
    } finally { process.env.CRON_SECRET = prev; }
  });
});

// Against a disposable test database only (tests/helpers/test-db.ts decides; never a shared or production one).
const LOCAL = TEST_DB.ok;
describe.skipIf(!LOCAL)(`owner alerts (test database)${dbSkipNote}`, async () => {
  const { query, pool } = await import("@/lib/db");
  const { aDoctorRows, runOwnerAlerts, dueItems, markAlerted } = await import("@/lib/owner-alerts");
  const visits = await import("@/app/api/visits/route");
  const alerts = await import("@/app/api/admin/owner-alerts/route");
  const M = "[t-owner]";
  const today = riyadhToday();
  const ids: Record<"a14" | "a13" | "aPostponed" | "b30", string> = { a14: "", a13: "", aPostponed: "", b30: "" };
  let rep = "", admins = 0;

  const doctor = async (key: keyof typeof ids, cls: string) => {
    ids[key] = (await query<{ id: string }>("INSERT INTO doctors(name, classification, created_at) VALUES($1,$2, now() - interval '60 days') RETURNING id::text id", [`${M} ${key}`, cls])).rows[0].id;
  };
  const visit = (doctorId: string, daysAgo: number, status = "completed") =>
    query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status) VALUES($1,$2, now() - make_interval(days => $3::int), $4, $5)", [doctorId, rep, daysAgo, `${M} visit notes`, status]);
  const cleanup = async () => {
    const docs = (await query<{ id: string }>("SELECT id::text id FROM doctors WHERE name LIKE $1", [`${M}%`])).rows.map(r => r.id);
    await query("DELETE FROM visits WHERE doctor_id = ANY($1::uuid[])", [docs]);
    await query("DELETE FROM alert_log WHERE subject = ANY($1::text[]) OR subject LIKE 't-owner-%'", [docs]);
    await query("DELETE FROM task_notifications WHERE kind IN ('a_doctor_unvisited','sales_opportunity') AND notification_date=$1::date", [today]);
    await query("DELETE FROM alert_log WHERE kind IN ('a_doctor_unvisited','sales_opportunity') AND alerted_on=$1::date", [today]);
    await query("DELETE FROM task_notifications WHERE kind='competitor_current' AND entity_id = ANY($1::text[])", [docs]);
    await query("DELETE FROM doctors WHERE id = ANY($1::uuid[])", [docs]);
  };

  beforeAll(async () => {
    await cleanup();
    rep = (await query<{ id: string }>("SELECT id::text id FROM users WHERE email='rep1@test.local'")).rows[0].id;
    admins = (await query<{ n: number }>("SELECT count(*)::int n FROM users WHERE role='admin' AND active")).rows[0].n;
    await doctor("a14", "A"); await doctor("a13", "a "); await doctor("aPostponed", "A"); await doctor("b30", "B");
    await visit(ids.a14, 14); await visit(ids.a13, 13);
    await visit(ids.aPostponed, 20); await visit(ids.aPostponed, 1, "postponed"); await visit(ids.aPostponed, 2, "cancelled");
    await visit(ids.b30, 30);
  });
  afterAll(async () => { await cleanup(); await pool.end(); });

  it("A doctors: 14 days in, 13 out; only completed visits reset the clock; only class A", async () => {
    const due = aUnvisited(await aDoctorRows(today), today);
    const mine = due.filter(d => Object.values(ids).includes(d.id));
    expect(mine.map(d => [d.id, d.days])).toEqual([[ids.aPostponed, 20], [ids.a14, 14]]);
    expect(mine.find(d => d.id === ids.a14)?.rep_id).toBe(rep);
  });

  it("the digest goes to the owner only, once a day, opening the listed doctors", async () => {
    await runOwnerAlerts(today);
    const rows = (await query<{ role: string; message: string; action_url: string }>(`SELECT u.role::text role, n.message, n.action_url FROM task_notifications n JOIN users u ON u.id=n.user_id
      WHERE n.kind='a_doctor_unvisited' AND n.notification_date=$1::date`, [today])).rows;
    expect(rows).toHaveLength(admins);
    expect(rows.every(r => r.role === "admin")).toBe(true); // not the sales manager, not the reps
    expect(rows[0].message).toContain(`${M} a14 (14 يومًا)`);
    expect(rows[0].message).not.toContain(`${M} a13`);
    expect(rows[0].action_url).toMatch(/^\/doctors(\/|\?ids=)/);
    const again = await runOwnerAlerts(today);
    expect(again.aDoctors.written).toBe(0); // one per day (unique index)
  });

  it("re-alert: the same state waits 7 days; a new state is sent at once", async () => {
    const items = [{ subject: "t-owner-1", reason: "", state: "s1" }, { subject: "t-owner-2", reason: "", state: "s1" }];
    await markAlerted("a_doctor_unvisited", items, "2020-01-01");
    expect(await dueItems("a_doctor_unvisited", items, "2020-01-07")).toEqual([]);
    expect(await dueItems("a_doctor_unvisited", [items[0], { ...items[1], state: "s2" }], "2020-01-07")).toEqual([{ ...items[1], state: "s2" }]);
    expect(await dueItems("a_doctor_unvisited", items, "2020-01-08")).toEqual(items);
    expect(await dueItems("sales_opportunity", items, "2020-01-02")).toEqual(items); // per kind
  });

  it("a competitor in current use alerts the owner once per doctor and competitor, as the visit is saved", async () => {
    session.user = { id: rep, role: "sales_rep", name: "مندوب" };
    const save = async (competitors: unknown[]) => {
      // one visit per doctor per day: the earlier ones move to the day before
      await query("UPDATE visits SET visited_at = visited_at - interval '1 day' WHERE sales_rep_id=$1 AND doctor_id=$2", [rep, ids.a13]);
      const r = await visits.POST(new Request("http://x/api/visits", { method: "POST", body: JSON.stringify({ doctorId: ids.a13, notes: `${M} competitor visit`, status: "completed", competitors }) }));
      expect(r.status).toBe(201);
    };
    const sent = async () => (await query<{ role: string; message: string; action_url: string }>(`SELECT u.role::text role, n.message, n.action_url FROM task_notifications n
      JOIN users u ON u.id=n.user_id WHERE n.kind='competitor_current' AND n.entity_id=$1 ORDER BY n.created_at`, [ids.a13])).rows;
    await save([{ name: "منافس تجريبي", usage: "current" }, { name: "منتج مجرب", usage: "tried" }]);
    let rows = await sent();
    expect(rows).toHaveLength(admins);
    expect(rows.every(r => r.role === "admin" && r.action_url === `/doctors/${ids.a13}`)).toBe(true);
    expect(rows[0].message).toContain("يستخدم حاليًا منافس تجريبي");
    expect(rows[0].message).not.toContain("منتج مجرب");
    await save([{ name: "منافس  تجريبي", usage: "current" }]); // the same competitor (same spelling key): no second alert
    expect(await sent()).toHaveLength(admins);
    await save([{ name: "منافس آخر", usage: "current" }]);
    rows = await sent();
    expect(rows).toHaveLength(2 * admins);
    expect(rows.at(-1)!.message).toContain("منافس آخر");
  });

  it("the cron call runs the digests", async () => {
    const prev = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "s3cret";
    try {
      const r = await alerts.GET(new Request("http://x/api/admin/owner-alerts", { headers: { authorization: "Bearer s3cret" } }));
      expect(r.status).toBe(200);
      expect((await r.json()).ok).toBe(true);
    } finally { process.env.CRON_SECRET = prev; }
  });
});
