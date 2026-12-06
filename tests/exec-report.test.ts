import { afterAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SCHEDULED_JOBS, attemptKey, dueScheduledJobs } from "../scripts/plan-reminder-worker.mjs";
import type { ExecInput } from "@/lib/exec-report-core";

// no Chromium in unit tests: each "PDF" is a few bytes naming the page it was given
const rendered: string[] = [];
vi.mock("@/lib/pdf-render", () => ({
  pdfAssets: async () => ({ fontCss: "", footerFontCss: "", logo: "data:image/png;base64," }),
  renderPdfs: async (jobs: Array<{ html: string }>) => jobs.map(j => { rendered.push(j.html); return Buffer.from(`%PDF-test ${j.html.length}`); }),
  renderPdf: async (job: { html: string }) => { rendered.push(job.html); return Buffer.from(`%PDF-test ${job.html.length}`); },
}));
const session = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => session.user }));

const { buildExecReport, cap, counted } = await import("@/lib/exec-report-core");
const { execHtml } = await import("@/lib/exec-report-html");
const { runExecReport, EXEC_FOLDER } = await import("@/lib/exec-report");
const { kindDef, notificationHref, DAILY_KINDS } = await import("@/lib/notifications/registry");
const { managerDenied } = await import("@/lib/manager-scope");

const input = (o: Partial<ExecInput> = {}): ExecInput => ({
  month: "2026-11", dataStart: "2025-01-01",
  facts: [
    { day: "2026-11-03", product: "p1", rep: "r1", city: "الرياض", v: 900 },
    { day: "2026-11-10", product: "p2", rep: "r2", city: "جدة", v: 100 },
    { day: "2026-03-10", product: "p1", rep: "r1", city: "الرياض", v: 1000 },
    { day: "2025-11-04", product: "p1", rep: "r1", city: "الرياض", v: 500 },
    { day: "2025-11-09", product: "p2", rep: "r2", city: "جدة", v: 300 },
    { day: "2025-12-01", product: "p2", rep: "r2", city: "جدة", v: 999 },
  ],
  names: { product: k => ({ p1: "PETITRA", p2: "LUMIRA" })[k] ?? "—", rep: k => ({ r1: "خالد", r2: "سارة" })[k] ?? "—" },
  targets: new Map([["2026-01", 500], ["2026-11", 1250], ["2026-12", 9999]]),
  customers: { active: 20, activeBefore: 18, new: [{ name: "عيادة <أ>", rep: "خالد", value12: 900 }], returned: 3, lost: [], net: 2, top10: 60, top1: 15, topName: "عيادة ب" },
  reps: [
    { name: "سارة", sales: 100, target: 500, score: 40, planned: 10, planDone: 5, completed: 7, required: 20, covered: 10 },
    { name: "خالد", sales: 900, target: 750, score: 80, planned: 8, planDone: 8, completed: 12, required: 10, covered: 9 },
  ],
  declining: [],
  pending: { plans: 0, doctors: 0, orders: 2, requests: 0 },
  gaps: { noOwner: [], noPrice: ["DERMAVIT"], unlinked: { n: 0, value: 0 }, unassigned: 0 },
  ...o,
});

describe("executive report data", () => {
  it("headline: month and year-to-date against target and last year", () => {
    const r = buildExecReport(input());
    expect(r.sales.month).toEqual({ cur: 1000, ly: 800, diff: 200, pct: 25 });
    expect(r.sales.ytd).toEqual({ cur: 2000, ly: 800, diff: 1200, pct: 150 }); // last year to 30 Nov: December is outside
    expect(r.target).toEqual({ month: 1250, ytd: 1750 });
    expect(r.achieved).toEqual({ month: 80, ytd: 114 });
  });
  it("movers: products and reps that rose and fell against the same month last year", () => {
    const r = buildExecReport(input());
    expect(r.movers.products.up.map(x => x.name)).toEqual(["PETITRA"]);
    expect(r.movers.products.down.map(x => [x.name, x.diff])).toEqual([["LUMIRA", -200]]);
    expect(r.movers.reps.up[0]).toMatchObject({ name: "خالد", diff: 400, pct: 80 });
  });
  it("without Daftra data last year: no growth figure and no movers", () => {
    const r = buildExecReport(input({ dataStart: "2026-01-01" }));
    expect(r.covered).toEqual({ month: false, ytd: false });
    expect(r.sales.month.pct).toBeNull();
    expect(r.movers.products).toEqual({ up: [], down: [] });
    expect(execHtml(r, { fontCss: "", logo: "data:," }, new Date("2026-12-01T05:15:00Z"))).toContain("لا تتوفر بيانات العام الماضي في دفترة");
  });
  it("reps: sorted by score, with sales %, plan % and coverage, and pace by the one pace scale", () => {
    const r = buildExecReport(input());
    expect(r.reps.map(x => [x.name, x.pct, x.plan, x.coverage, x.pace])).toEqual([["خالد", 120, 100, 90, "good"], ["سارة", 20, 50, 50, "bad"]]);
  });
  it("«يحتاج قرارك» lists only what exists", () => {
    const r = buildExecReport(input());
    expect(r.decisions.map(d => d.key)).toEqual(["pace", "pending", "gaps"]);
    expect(r.decisions[0].title).toBe("مندوب واحد دون 85% من هدف الشهر");
    expect(r.decisions[1].lines).toEqual(["طلبيات وعينات من الزيارات: 2"]);
    expect(r.decisions[2].lines).toEqual(["منتجات غير مربوطة بسعر دفترة: DERMAVIT"]);
    const clean = buildExecReport(input({ reps: [], pending: { plans: 0, doctors: 0, orders: 0, requests: 0 }, gaps: { noOwner: [], noPrice: [], unlinked: { n: 0, value: 0 }, unassigned: 0 } }));
    expect(clean.decisions).toEqual([]);
    expect(execHtml(clean, { fontCss: "", logo: "data:," })).toContain("لا توجد بنود تحتاج قرارك هذا الشهر");
  });
  it("caps long name lists with «و N أخرى» and escapes names", () => {
    expect(cap([1, 2, 3, 4], 3)).toEqual({ shown: [1, 2, 3], more: 1 });
    const many = Array.from({ length: 15 }, (_, i) => ({ name: `عيادة ${i}`, rep: null, value12: 15 - i }));
    const r = buildExecReport(input({ customers: { ...input().customers, lost: many } }));
    expect(r.customers.lostList.more).toBe(3);
    const html = execHtml(r, { fontCss: "", logo: "data:," });
    expect(html).toContain("و 3 أخرى");
    expect(html).toContain("عيادة &lt;أ&gt;");
    expect(counted(11, { one: "", two: "", few: "مناديب", many: "مندوبًا" })).toBe("11 مندوبًا");
  });
});

describe("schedule, notice and permissions", () => {
  const due = (last: Record<string, string>, iso: string) => dueScheduledJobs(last, new Date(iso)).map((j: { job: string; period: string }) => `${j.job}@${j.period}`);
  it("runs on the 1st from 08:15 Riyadh for the month, retried every 30 minutes that day", () => {
    const job = SCHEDULED_JOBS.find(j => j.job === "exec_monthly_report")!;
    expect(job).toMatchObject({ path: "/api/admin/reports/executive", monthDay: 1, at: [8, 15], until: 24, retryMin: 30 });
    expect(due({}, "2026-12-01T05:14:00.000Z")).not.toContain("exec_monthly_report@2026-12");
    expect(due({}, "2026-12-01T05:15:00.000Z")).toContain("exec_monthly_report@2026-12");
    expect(due({}, "2026-12-01T20:59:00.000Z")).toContain("exec_monthly_report@2026-12");
    expect(due({}, "2026-12-02T05:15:00.000Z").some((x: string) => x.startsWith("exec_monthly_report"))).toBe(false);
    const j = { ...job, period: "2026-12" };
    expect(attemptKey(j, new Date("2026-12-01T05:15:00.000Z"))).not.toBe(attemptKey(j, new Date("2026-12-01T05:45:00.000Z")));
  });
  it("the worker's call passes the proxy; PDFs are traced into the build", () => {
    const proxy = readFileSync(path.resolve(__dirname, "../src/proxy.ts"), "utf8");
    expect(proxy.match(/const CRON_PATHS = \[([^\]]*)\]/)![1]).toContain('"/api/admin/reports/executive"');
    const cfg = readFileSync(path.resolve(__dirname, "../next.config.mjs"), "utf8");
    for (const p of ["/api/admin/reports/executive", "/api/admin/reports/executive/pdf"]) expect(cfg).toContain(`"${p}": ["./src/lib/pdf-assets/*.woff2"`);
  });
  it("one owner notice per month, title-only on the phone, opening the file", () => {
    expect(DAILY_KINDS).toContain("exec_monthly_report");
    expect(kindDef("exec_monthly_report").push).toBe("title");
    expect(notificationHref({ kind: "exec_monthly_report", entity_id: "f1" }, "admin")).toBe("/library?file=f1");
  });
  it("the sales manager is kept out of both routes", async () => {
    for (const p of ["/api/admin/reports/executive", "/api/admin/reports/executive?month=2026-11", "/api/admin/reports/executive/pdf?month=2026-11"]) expect(managerDenied(p), p).toBe(true);
    expect(managerDenied("/api/admin/reports/hub")).toBe(false);
    const route = await import("@/app/api/admin/reports/executive/route");
    const pdf = await import("@/app/api/admin/reports/executive/pdf/route");
    session.user = { id: "u", role: "admin", manager: false };
    expect((await route.GET(new Request("http://x/api/admin/reports/executive"))).status).toBe(403); // no cron secret
    for (const u of [{ id: "m", role: "admin", manager: true }, { id: "m", role: "sales_manager", manager: true }, { id: "r", role: "sales_rep" }]) {
      session.user = u;
      expect((await route.POST(new Request("http://x/api/admin/reports/executive?month=2026-11", { method: "POST" }))).status, String(u.role)).toBe(403);
      expect((await pdf.GET(new Request("http://x/api/admin/reports/executive/pdf?month=2026-11"))).status, String(u.role)).toBe(403);
    }
    session.user = { id: "u", role: "admin", manager: false };
    expect((await pdf.GET(new Request("http://x/api/admin/reports/executive/pdf?month=2099-01"))).status).toBe(400);
    expect((await route.POST(new Request("http://x/api/admin/reports/executive?month=bad", { method: "POST" }))).status).toBe(400);
  });
});

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM pg_indexes WHERE indexname='library_files_exec_report_unique'").then(r => r.rowCount === 1, () => false) : false;
const MONTH = "2020-01";
const cleanup = async () => {
  if (!reachable) return;
  await db!.query("DELETE FROM library_files WHERE source_kind='exec_monthly_report' AND source_id=$1", [MONTH]);
  await db!.query("DELETE FROM task_notifications WHERE kind='exec_monthly_report' AND notification_date=$1", [`${MONTH}-01`]);
};
afterAll(async () => { await cleanup(); await db?.end(); });

describe.skipIf(!reachable)("monthly job against PostgreSQL", () => {
  it("one file per month in «التقارير التنفيذية»: a rerun replaces it; one notice to the owner only", async () => {
    await cleanup();
    const first = await runExecReport(MONTH, "2020-02-01", new Date("2020-02-01T05:15:00Z"));
    expect(first.file.created).toBe(true);
    const second = await runExecReport(MONTH, "2020-02-01", new Date("2020-02-01T05:45:00Z"));
    expect(second.file).toEqual({ id: first.file.id, created: false });
    const rows = (await db!.query("SELECT folder, mime, name FROM library_files WHERE source_kind='exec_monthly_report' AND source_id=$1 AND deleted_at IS NULL", [MONTH])).rows;
    expect(rows).toEqual([{ folder: EXEC_FOLDER, mime: "application/pdf", name: "التقرير التنفيذي - يناير 2020.pdf" }]);
    const notes = (await db!.query("SELECT u.role::text role, n.action_url FROM task_notifications n JOIN users u ON u.id=n.user_id WHERE n.kind='exec_monthly_report' AND n.notification_date=$1", [`${MONTH}-01`])).rows;
    const admins = (await db!.query("SELECT count(*)::int n FROM users WHERE role='admin' AND active")).rows[0].n;
    expect(notes).toHaveLength(admins);
    expect(notes.every(n => n.role === "admin" && n.action_url === `/library?file=${first.file.id}`)).toBe(true);
    expect(rendered.at(-1)).toContain("يناير 2020");
  });
});
