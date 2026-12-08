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
const { rangeHtml, repDayHtml } = await import("@/lib/visit-report-html");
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
  const visit = {
    id: "v", hm: "10:15", status: "completed", planned: true, coach: null as string | null, doctor_name: "د. سارة", classification: "A", clinic_name: "عيادة", city: "جدة", specialty: null,
    score: 82, band: "excellent", presented: [] as Array<{ product_id: string; name: string; reaction: string }>, sampleItems: [] as Array<{ name: string; quantity: number }>, detail_sec: 0, follow_up_at: null, follow_up_note: null, notes: "",
    lat: 24.7, lng: 46.7, accuracy_m: 12, distance_m: 40, burst_clinics: 0, burst_size: 0, flags: [] as Array<{ code: string; label: string; tone: string }>, competitors: [] as unknown[],
  };
  const kpi = { visits: 1, postponed: 0, cancelled: 0, doctors: 1, clinics: 1, avgQuality: 82, orders: 0, followups: 0, presented: 0, positivePct: 0 };
  const busy = (visits: unknown[]) => repDayHtml({ ...day, visits, kpi, bands: { excellent: 1, good: 0, weak: 0 }, first: "10:15", last: "10:15", adherence: { planned: 1, done: 1 } } as never, { fontCss: "", logo: "data:," });
  const body = (html: string) => html.slice(html.indexOf("<body>"));

  it("an empty day says so, lists the planned doctors on one line, escapes names and has the manager's sign-off", () => {
    const html = repDayHtml(day as never, { fontCss: "", logo: "data:," }, new Date("2026-12-03T20:45:00Z"));
    expect(html).toContain("لم تُسجَّل أي زيارة مكتملة في هذا اليوم");
    expect(html).toMatch(/في خطة اليوم <span class="num">\(1\)<\/span><\/b><span dir="auto">د\. اختبار<\/span><span class="cls cls-A">A<\/span>/);
    expect(html).toContain("مندوب &lt;تجربة&gt;");
    expect(html).toContain("الخميس");
    expect(html).toContain("التوقيع");
  });
  it("a visit row tags the coach and the competitor, escaped, instead of a block", () => {
    const html = busy([{ ...visit, coach: "مدير المبيعات", competitors: [{ name: "Filler <X>", company: "شركة أ", usage: "current", price: 850, offer: "علبة مجانية مع كل 5", note: "" }] }]);
    expect(html).toContain("مرافقة: مدير المبيعات");
    expect(html).toContain("منافس: <bdi>Filler &lt;X&gt;</bdi> · يستخدمه · 850 ر.س");
    expect(html).toContain("يستخدم منافسًا حاليًا"); // and the exception line
  });
  it("prints nothing empty: no dashes, no empty labels, no location line for a good GPS fix", () => {
    const html = body(busy([visit]));
    for (const x of ["—", "لا يوجد", "دقة GPS", "بدون ملاحظات", "تنبيهات", "لم يُزر", "العمل المكتبي", "has-note"]) expect(html, x).not.toContain(x);
    expect(html).toContain(`<span class="q num ok">82</span>`);
  });
  it("flags a far or weak GPS fix with a short reason and prints the whole note", () => {
    const far = { ...visit, notes: "ن".repeat(300), distance_m: 1250, flags: [{ code: "far", label: "far", tone: "red" }] };
    const weak = { ...visit, id: "w", accuracy_m: 180, flags: [{ code: "weak_gps", label: "weak", tone: "amber" }] };
    const html = busy([far, weak]);
    expect(html).toContain("بعيد عن العيادة 1.3 كم");
    expect(html).toContain(`دقة GPS <span class="num">180</span> م`);
    expect(html).toContain(`${"ن".repeat(300)}</span>`);
  });
  it("completed visits come first, from the plan then outside it; postponed then planned-and-cancelled close the report", () => {
    const html = body(busy([
      { ...visit, id: "a", doctor_id: "d1", doctor_name: "طبيب الخطة" },
      { ...visit, id: "b", doctor_id: "d2", doctor_name: "طبيب إضافي", planned: false },
      { ...visit, id: "c", doctor_id: "d3", doctor_name: "طبيب ملغى", status: "cancelled", score: null, notes: "العيادة مغلقة" },
      { ...visit, id: "e", doctor_id: "d4", doctor_name: "ملغى خارج الخطة", status: "cancelled", planned: false, score: null },
      { ...visit, id: "f", doctor_id: "d5", doctor_name: "طبيب مؤجل", status: "postponed", score: null },
    ]));
    const at = (x: string) => html.indexOf(x);
    for (const x of ["من الخطة <span", "خارج الخطة <span", "طبيب الخطة", "طبيب إضافي", "مؤجلة <span", "ملغاة من الخطة", "العيادة مغلقة"]) expect(at(x), x).toBeGreaterThan(-1);
    expect(at("طبيب الخطة")).toBeLessThan(at("خارج الخطة <span"));
    expect(at("خارج الخطة <span")).toBeLessThan(at("طبيب إضافي"));
    expect(at("طبيب إضافي")).toBeLessThan(at("مؤجلة <span"));
    expect(at("مؤجلة <span")).toBeLessThan(at("ملغاة من الخطة"));
    expect(html).not.toContain("ملغى خارج الخطة");
    expect(html).not.toContain(">مكتملة<");
  });
  it("orders come from Daftra: the day counts samples only, with no orders cell or column", () => {
    const html = body(repDayHtml({ ...day, visits: [{ ...visit, sampleItems: [{ name: "Q", quantity: 3 }] }], kpi: { ...kpi, orders: 4 }, sampleUnits: 3, bands: { excellent: 1, good: 0, weak: 0 }, first: "10:15", last: "10:15", adherence: { planned: 1, done: 1 } } as never, { fontCss: "", logo: "data:," }));
    expect(html).toContain(`<div class="l">العينات</div><div class="v"><span class="num">3</span></div>`);
    expect(html).not.toContain("طلب");
    expect(html.match(/<th[ >]/g)).toHaveLength(5);
  });
  it("products are short names with a reaction dot; the exceptions stop at five lines", () => {
    const presented = [{ product_id: "p", name: "Profhilo Structura Extra Long Name", reaction: "not_interested" }, { product_id: "q", name: "Sunekos", reaction: "interested" }];
    const rows = Array.from({ length: 3 }, (_, i) => ({ ...visit, id: `v${i}`, planned: false, score: 30, band: "weak", presented, notes: "",
      competitors: [{ name: "Regenera", company: null, usage: "current", price: null, offer: "", note: "" }], flags: [{ code: "far", label: "", tone: "red" }, { code: "no_notes", label: "", tone: "amber" }, { code: "no_gps", label: "", tone: "amber" }] }));
    const html = busy(rows);
    expect(html).toContain(`<i class="bad"></i><span dir="auto">Profhilo Structura Ex…</span>`);
    expect(html).toContain(`<i class="ok"></i><span dir="auto">Sunekos</span>`);
    expect(html.match(/<li/g)).toHaveLength(5);
  });
});

describe("period / team page", () => {
  const v = (rep: string, score: number) => ({ id: rep + score, rep_id: rep, rep_name: rep === "a" ? "أحمد" : "سعيد", day: "2026-12-01", hm: "10:00", status: "completed", visited_at: "x",
    doctor_name: "د. نور", planned: true, score, band: score >= 75 ? "excellent" : "weak", presented: [], samples: 2, orders: 1, flags: [], rating: null });
  it("a row per rep (a planned rep without visits too) and the exceptions, no list of visits", () => {
    const html = rangeHtml({ from: "2026-12-01", to: "2026-12-07", repId: "", repName: "", visits: [v("a", 80), v("a", 40)],
      kpi: { visits: 2, doctors: 1, clinics: 1, avgQuality: 60, samples: 4, orders: 2, followups: 0, presented: 0, positivePct: 0, detailMin: 0, postponed: 0, cancelled: 0 },
      bands: { excellent: 1, good: 0, weak: 1 }, adherence: [{ rep_id: "a", rep_name: "أحمد", planned: 2, done: 2 }, { rep_id: "b", rep_name: "سعيد", planned: 5, done: 0 }] } as never, { fontCss: "", logo: "data:," });
    expect(html).toContain("أحمد");
    expect(html).toContain("التزام بالخطة أقل من 70%");
    expect(html).toContain("سعيد 0%");
    expect(html).toContain("جودة ضعيفة");
    expect(html).not.toContain("تفاصيل الزيارات");
    expect(html.match(/<tr>/g)).toHaveLength(3); // header + two reps
    expect(html).not.toContain("الطلبات");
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
    expect(rendered.some(h => h.includes("لم تُسجَّل أي زيارة مكتملة في هذا اليوم"))).toBe(true);
  });
});

describe("one visit per doctor and day", () => {
  const v = (x: Record<string, unknown>) => ({ id: "x", rep_id: "r", doctor_id: "d", day: "2026-12-03", visited_at: "2026-12-03T08:00:00Z", status: "completed", score: 60, notes: "",
    presented: [], samples: 0, orders: 0, detail_sec: 0, attachments: 0, followups: 0, follow_up_at: null, follow_up_note: null, flags: [], ...x }) as never;
  it("folds a repeat into the best completed visit, keeps its notes and items, drops postponed or cancelled entries of that doctor", async () => {
    const { oneVisitPerDoctorDay } = await import("@/lib/visit-intel");
    const out = oneVisitPerDoctorDay([
      v({ id: "1", notes: "أول", samples: 2, presented: [{ product_id: "p", name: "P", reaction: "interested" }] }),
      v({ id: "2", visited_at: "2026-12-03T09:00:00Z", score: 80, notes: "ثانية", orders: 1, presented: [{ product_id: "q", name: "Q", reaction: "neutral" }] }),
      v({ id: "3", status: "cancelled", score: null }),
      v({ id: "4", doctor_id: "e", status: "postponed", score: null }), v({ id: "5", doctor_id: "e", status: "postponed", score: null }),
      v({ id: "6", day: "2026-12-04" }),
    ]) as unknown as Array<{ id: string; notes: string; samples: number; orders: number; presented: unknown[] }>;
    expect(out.map(x => x.id)).toEqual(["2", "4", "6"]);
    expect(out[0]).toMatchObject({ notes: "ثانية\nأول", samples: 2, orders: 1 });
    expect(out[0].presented).toHaveLength(2);
  });
});
