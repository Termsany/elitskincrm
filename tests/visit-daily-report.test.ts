import { afterAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SCHEDULED_JOBS, attemptKey, dueScheduledJobs } from "../scripts/plan-reminder-worker.mjs";

// no Chromium in unit tests: each "PDF" is a few bytes naming the page it was given
const rendered: string[] = [];
vi.mock("@/lib/pdf-render", () => ({
  pdfAssets: async () => ({ fontCss: "", footerFontCss: "", logo: "data:image/png;base64," }),
  renderPdfs: async (jobs: Array<{ html: string }>) => jobs.map(j => { rendered.push(j.html); return Buffer.from(`%PDF-test ${j.html.length}`); }),
  renderPdf: async () => Buffer.from("%PDF-test"),
}));
const session = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => session.user }));

const { dailyReportWanted, runDailyReports, DAILY_FOLDER, dailyLibraryUrl } = await import("@/lib/visit-daily-report");
const { repDayHtml, repDayFooter } = await import("@/lib/visit-report-html");
const { kindDef, notificationHref, DAILY_KINDS } = await import("@/lib/notifications/registry");
const { managerDenied } = await import("@/lib/manager-scope");

describe("daily visit report schedule (reminder worker)", () => {
  const due = (last: Record<string, string>, iso: string) => dueScheduledJobs(last, new Date(iso)).map((j: { job: string; period: string }) => `${j.job}@${j.period}`);
  it("runs every day at 23:45 Riyadh, for that day, and not after midnight", () => {
    const job = SCHEDULED_JOBS.find(j => j.job === "visit_daily_report")!;
    expect(job).toMatchObject({ path: "/api/admin/visits/daily-report", at: [23, 45], until: 24 });
    expect(job.weekday).toBeUndefined();
    expect(due({}, "2026-12-05T20:44:00.000Z")).not.toContain("visit_daily_report@2026-12-05"); // 23:44
    expect(due({}, "2026-12-05T20:45:00.000Z")).toContain("visit_daily_report@2026-12-05"); // 23:45
    expect(due({}, "2026-12-06T20:59:00.000Z")).toContain("visit_daily_report@2026-12-06"); // Sunday 23:59
    expect(due({ visit_daily_report: "2026-12-05" }, "2026-12-05T20:50:00.000Z")).not.toContain("visit_daily_report@2026-12-05");
    expect(due({}, "2026-12-05T21:00:00.000Z").some((x: string) => x.startsWith("visit_daily_report"))).toBe(false); // 00:00 the next day
  });
  it("lets the worker's call through the proxy (the route checks CRON_SECRET itself)", () => {
    const proxy = readFileSync(path.resolve(__dirname, "../src/proxy.ts"), "utf8");
    expect(proxy.match(/const CRON_PATHS = \[([^\]]*)\]/)![1]).toContain('"/api/admin/visits/daily-report"');
  });
  it("retries a failed run every 5 minutes before midnight; other jobs keep the hourly slot", () => {
    const job = { ...SCHEDULED_JOBS.find(j => j.job === "visit_daily_report")!, period: "2026-12-05" };
    expect(attemptKey(job, new Date("2026-12-05T20:45:00.000Z"))).toBe(attemptKey(job, new Date("2026-12-05T20:49:00.000Z")));
    expect(attemptKey(job, new Date("2026-12-05T20:45:00.000Z"))).not.toBe(attemptKey(job, new Date("2026-12-05T20:50:00.000Z")));
    const hourly = { job: "x", period: "2026-12-05" };
    expect(attemptKey(hourly, new Date("2026-12-05T05:00:00.000Z"))).toBe("2026-12-05:8");
  });
});

describe("who gets a daily report", () => {
  const base = { visits: 0, planned: 0, office: 0, leave: false, weekend: false };
  it("skips a rep on approved leave with no visits and no plan, but keeps a planned day without visits", () => {
    expect(dailyReportWanted({ ...base, leave: true })).toBe(false);
    expect(dailyReportWanted({ ...base, leave: true, planned: 4 })).toBe(true);
    expect(dailyReportWanted({ ...base, planned: 4 })).toBe(true);
    expect(dailyReportWanted({ ...base, visits: 2, leave: true })).toBe(true);
  });
  it("a quiet work day is reported; a quiet weekend only with office time", () => {
    expect(dailyReportWanted(base)).toBe(true);
    expect(dailyReportWanted({ ...base, weekend: true })).toBe(false);
    expect(dailyReportWanted({ ...base, weekend: true, office: 1 })).toBe(true);
  });
});

describe("notice and permissions", () => {
  it("the owner's notice is a daily kind, title-only on the phone, opening the day in the library folder", () => {
    expect(DAILY_KINDS).toContain("visit_daily_report");
    expect(kindDef("visit_daily_report").push).toBe("title");
    const url = dailyLibraryUrl("2026-12-05");
    expect(notificationHref({ kind: "visit_daily_report", action_url: url }, "admin")).toBe(url);
    expect(decodeURIComponent(url)).toBe(`/library?folder=${DAILY_FOLDER}&q=2026-12-05`);
  });
  it("keeps the sales manager out of the PDF and daily-report routes (he has no library)", () => {
    for (const p of ["/api/admin/visits/pdf", "/api/admin/visits/pdf?period=today", "/api/admin/visits/daily-report"]) expect(managerDenied(p), p).toBe(true);
    expect(managerDenied("/api/admin/visits/report")).toBe(false); // the Excel report keeps its hub permissions
  });
  it("daily-report: GET only with the cron secret, POST only by the owner", async () => {
    const route = await import("@/app/api/admin/visits/daily-report/route");
    session.user = { id: "u", role: "admin", manager: false };
    expect((await route.GET(new Request("http://x/api/admin/visits/daily-report"))).status).toBe(403);
    session.user = { id: "m", role: "sales_manager", manager: true };
    expect((await route.POST(new Request("http://x/api/admin/visits/daily-report", { method: "POST" }))).status).toBe(403);
    session.user = { id: "m", role: "admin", manager: true };
    expect((await route.POST(new Request("http://x/api/admin/visits/daily-report", { method: "POST" }))).status).toBe(403);
    session.user = { id: "r", role: "sales_rep" };
    expect((await route.POST(new Request("http://x/api/admin/visits/daily-report", { method: "POST" }))).status).toBe(403);
    session.user = null;
    expect((await route.POST(new Request("http://x/api/admin/visits/daily-report", { method: "POST" }))).status).toBe(401);
  });
  it("pdf: the owner only", async () => {
    const route = await import("@/app/api/admin/visits/pdf/route");
    for (const u of [{ id: "m", role: "admin", manager: true }, { id: "m", role: "sales_manager", manager: true }, { id: "r", role: "sales_rep" }]) {
      session.user = u;
      expect((await route.GET(new Request("http://x/api/admin/visits/pdf?period=today"))).status, String(u.role)).toBe(403);
    }
  });
});

describe("rep-day page", () => {
  const day = {
    day: "2026-12-03", rep: { id: "r", name: "مندوب <تجربة>" }, leave: false, visits: [], kpi: { visits: 0, postponed: 0, cancelled: 0 } as never, bands: { excellent: 0, good: 0, weak: 0 },
    classes: { A: 0, B: 0, C: 0, other: 0 }, sampleUnits: 0, adherence: { planned: 1, done: 0 }, first: null, last: null, office: [],
    planned: [{ doctor_id: "d", doctor_name: "د. اختبار", classification: "A", clinic_name: "عيادة", city: "الرياض", done_week: false, visited: false }],
    missed: [],
  };
  it("an empty day says so, lists the planned doctors, escapes names and has the manager's sign-off", () => {
    const html = repDayHtml(day as never, { fontCss: "", logo: "data:," }, new Date("2026-12-03T20:45:00Z"));
    expect(html).toContain("لم تُسجَّل أي زيارة في هذا اليوم");
    expect(html).toContain("د. اختبار");
    expect(html).toContain("مندوب &lt;تجربة&gt;");
    expect(html).toContain("الخميس");
    expect(html).toContain("التوقيع");
    expect(repDayFooter(new Date("2026-12-03T20:45:00Z"))).toMatch(/^Elite Skin · تقرير يوم المندوب · تاريخ الإنشاء 3 ديسمبر 2026/);
  });
  it("a visit card shows the coach who attended it and the competitor entries, escaped", () => {
    const visit = {
      id: "v", hm: "10:15", status: "completed", planned: true, coach: "مدير المبيعات", doctor_name: "د. سارة", classification: "A", clinic_name: "عيادة", city: "جدة", specialty: null,
      score: null, band: null, presented: [], sampleItems: [], orderItems: [], detail_sec: 0, follow_up_at: null, follow_up_note: null, notes: "",
      lat: null, lng: null, accuracy_m: null, distance_m: null, burst_clinics: 0, burst_size: 0, flags: [],
      competitors: [{ name: "Filler <X>", company: "شركة أ", usage: "current", price: 850, offer: "علبة مجانية مع كل 5", note: null }],
    };
    const html = repDayHtml({ ...day, visits: [visit] } as never, { fontCss: "", logo: "data:," });
    expect(html).toContain("مرافقة: مدير المبيعات");
    expect(html).toContain("Filler &lt;X&gt;");
    expect(html).toContain("يستخدمه حاليًا");
    expect(html).toContain("علبة مجانية مع كل 5");
    expect(html).toMatch(/850/);
  });
});

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM pg_indexes WHERE indexname='library_files_daily_report_unique'").then(r => r.rowCount === 1, () => false) : false;
// a past Sunday with no data: every active rep gets an (empty) report
const DAY = "2020-01-05";
const cleanup = async () => {
  if (!reachable) return;
  await db!.query("DELETE FROM library_files WHERE source_kind='visit_daily_report' AND source_id LIKE $1", [`${DAY}:%`]);
  await db!.query("DELETE FROM task_notifications WHERE kind='visit_daily_report' AND notification_date=$1", [DAY]);
};
afterAll(async () => { await cleanup(); await db?.end(); });

describe.skipIf(!reachable)("daily job against PostgreSQL", () => {
  it("one file per rep and day in «التقارير اليومية»: a rerun replaces it; one notice to the owner only", async () => {
    await cleanup();
    const reps = (await db!.query("SELECT id::text id FROM users WHERE role='sales_rep' AND active")).rows.map(r => r.id).sort();
    const first = await runDailyReports(DAY, new Date("2020-01-05T20:45:00Z"));
    expect(first.files.map(f => f.repId).sort()).toEqual(reps);
    expect(first.files.every(f => f.created)).toBe(true);
    const second = await runDailyReports(DAY, new Date("2020-01-05T20:50:00Z"));
    expect(second.files.every(f => !f.created)).toBe(true);
    expect(second.files.map(f => f.id).sort()).toEqual(first.files.map(f => f.id).sort());
    const rows = (await db!.query("SELECT folder, mime, source_id, size_bytes, name FROM library_files WHERE source_kind='visit_daily_report' AND source_id LIKE $1 AND deleted_at IS NULL", [`${DAY}:%`])).rows;
    expect(rows).toHaveLength(reps.length);
    expect(rows.every(r => r.folder === DAILY_FOLDER && r.mime === "application/pdf" && r.name.endsWith(".pdf"))).toBe(true);
    const notes = (await db!.query("SELECT u.role::text role, n.message, n.action_url FROM task_notifications n JOIN users u ON u.id=n.user_id WHERE n.kind='visit_daily_report' AND n.notification_date=$1", [DAY])).rows;
    const admins = (await db!.query("SELECT count(*)::int n FROM users WHERE role='admin' AND active")).rows[0].n;
    expect(notes).toHaveLength(admins);
    expect(notes.every(n => n.role === "admin")).toBe(true);
    expect(notes[0].message).toMatch(/^تقارير زيارات يوم الأحد، 5 يناير 2020: /);
    expect(notes[0].action_url).toBe(dailyLibraryUrl(DAY));
    expect(rendered.some(h => h.includes("لم تُسجَّل أي زيارة في هذا اليوم"))).toBe(true);
  });
});
