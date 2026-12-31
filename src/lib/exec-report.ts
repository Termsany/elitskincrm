import { query } from "@/lib/db";
import { closeOf, closeVersion } from "@/lib/period-close";
import type { ExecReport } from "@/lib/exec-report-core";
import { notify } from "@/lib/notifications/notify";
import { pdfAssets, renderPdf } from "@/lib/pdf-render";
import { saveReportFile } from "@/lib/library";
import { companyMonthTargets, monthEnd } from "@/lib/targets";
import { repScores } from "@/lib/rep-score";
import { decliningClients } from "@/lib/clinic-account";
import { pendingDoctorRequestSql, pendingHrRequestSql, pendingPlanSql, pendingServiceRequestSql } from "@/lib/admin-pending";
import { concentration, movement } from "@/lib/customer-movement";
import { describeCustomers, growthFacts, movementData } from "@/lib/growth";
import { buildExecReport, type ExecInput } from "@/lib/exec-report-core";
import { execFooter, execHtml, monthAr } from "@/lib/exec-report-html";

/**
 * The monthly executive report (PDF, owner only): on the 1st at 08:15 Riyadh the worker builds last month for the whole
 * company into the library folder «التقارير التنفيذية» and one notice goes to the owner. One live file per month
 * (unique index of migration 092): a rebuild replaces it and refreshes the notice.
 */
export const EXEC_FOLDER = "التقارير التنفيذية";
export const EXEC_SOURCE = "exec_monthly_report" as const;
export const execFileName = (month: string) => `التقرير التنفيذي - ${monthAr(month)}.pdf`;
export const MONTH_RE = /^20\d\d-(0[1-9]|1[0-2])$/;

/** Loads every number the report needs for a closed month. */
export async function execInput(month: string, today: string): Promise<ExecInput> {
  const end = monthEnd(month), year = Number(month.slice(0, 4));
  const [g, targets, mv, scores, declining, pending, gaps] = await Promise.all([
    growthFacts(`${year - 1}-01-01`, end), companyMonthTargets(year), movementData(end), repScores(month, today),
    decliningClients(null, end),
    query<ExecInput["pending"]>(`SELECT (SELECT count(*) FROM plans p WHERE ${pendingPlanSql("p")})::int plans,
        (SELECT count(*) FROM doctor_requests d WHERE ${pendingDoctorRequestSql("d")})::int doctors,
        (SELECT count(*) FROM visit_items vi WHERE vi.approval_status='pending')::int orders,
        (SELECT count(*) FROM service_requests r WHERE (${pendingServiceRequestSql("r")}) OR (${pendingHrRequestSql("r")}))::int requests`),
    Promise.all([
      query<{ name: string }>(`SELECT p.name FROM products p LEFT JOIN users u ON u.id = p.rep_id
        WHERE p.active AND NOT COALESCE((u.active OR u.house) AND u.role='sales_rep', false) ORDER BY p.sort_order, p.name`),
      query<{ name: string }>(`SELECT p.name FROM products p LEFT JOIN daftra_products dp ON dp.id = p.daftra_product_id
        WHERE p.active AND COALESCE(dp.list_price, 0) <= 0 ORDER BY p.sort_order, p.name`),
      // daftra_sales_v has a clinic when the customer is linked (daftra_client_links or clinics.daftra_client_id)
      query<{ n: number; value: number }>(`SELECT count(DISTINCT client_id)::int n, COALESCE(sum(value), 0)::float8 value FROM daftra_sales_v
        WHERE clinic_id IS NULL AND client_id IS NOT NULL AND invoice_date BETWEEN $1::date AND $2::date`, [`${month}-01`, end]),
    ]),
  ]);
  const m = movement(mv.p, month, end), conc = concentration([...mv.value12.values()]);
  const topId = [...mv.value12].sort((a, b) => b[1] - a[1])[0]?.[0];
  const [newC, lostC, top] = await Promise.all([describeCustomers(mv, m.new), describeCustomers(mv, m.lost), topId ? describeCustomers(mv, [topId]) : Promise.resolve([])]);
  const unassigned = g.facts.reduce((s, f) => !f.rep && f.day.startsWith(month) ? s + f.v : s, 0);
  return {
    month, dataStart: g.start, facts: g.facts, names: g.names, targets,
    customers: { active: m.active, activeBefore: m.activeBefore, new: newC, returned: m.returned.length, lost: lostC, net: m.net, top10: conc.top10, top1: conc.top1, topName: top[0]?.name ?? null },
    reps: scores.rows.map(r => ({ name: r.name, sales: r.raw.mtd, target: r.raw.target, score: r.score, planned: r.raw.planned, planDone: r.raw.planDone, completed: r.raw.completed, required: r.raw.required, covered: r.raw.covered })),
    declining: declining.filter(x => x.monthly_avg > 0).map(x => ({ name: x.clinic_name || x.name, rep: x.rep_name, status: x.status, days_since: x.days_since, change: x.change, monthly_avg: x.monthly_avg })),
    pending: pending.rows[0],
    gaps: { noOwner: gaps[0].rows.map(r => r.name), noPrice: gaps[1].rows.map(r => r.name), unlinked: { n: gaps[2].rows[0]?.n ?? 0, value: Number(gaps[2].rows[0]?.value ?? 0) }, unassigned },
  };
}

/** The report of a month as PDF bytes. A closed month is read from its close (fixed, «نهائي» with its version); an open one is built live and marked «أولي». */
export async function execPdf(month: string, today: string, at = new Date(), version?: number) {
  const closed = version ? await closeVersion(month, version) : await closeOf(month);
  if (version && !closed?.snapshot.report) throw new Error("no report kept for this version");
  const kept = closed?.snapshot.report as ExecReport | null | undefined;
  const report = kept ?? buildExecReport(await execInput(month, today));
  const status = kept ? `نهائي · الإصدار ${closed!.version} · أُقفل ${closed!.closed_at}` : "أولي · الشهر غير مقفل";
  const buf = await renderPdf({ html: execHtml(report, await pdfAssets(), at), footer: `${execFooter(at)} · ${status}` });
  return { buf, report, final: !!kept, version: kept ? closed!.version : null };
}
/** The executive report of a month as plain data, to be kept with its close. */
export const execReportData = async (month: string, today: string) => buildExecReport(await execInput(month, today));

/** Builds the month, keeps it in «التقارير التنفيذية» (replacing that month's file) and sends the owner one notice. */
export async function runExecReport(month: string, today: string, at = new Date()) {
  const owner = (await query<{ id: string }>(`SELECT id::text id FROM users WHERE role='admin' AND active ORDER BY created_at LIMIT 1`)).rows[0];
  if (!owner) throw new Error("no active owner account");
  const { buf, report } = await execPdf(month, today, at);
  const file = await saveReportFile(EXEC_SOURCE, month, { ownerId: owner.id, name: execFileName(month), folder: EXEC_FOLDER,
    description: `التقرير التنفيذي لشهر ${monthAr(month)} — يُنشأ تلقائيًا أول كل شهر`, buf });
  const ach = report.achieved.month === null ? "" : ` (${report.achieved.month}% من الهدف)`;
  const notified = (await notify({ kind: "exec_monthly_report", to: { group: "admins" }, day: `${month}-01`, refresh: true, url: `/library?file=${file.id}`,
    message: `التقرير التنفيذي لشهر ${monthAr(month)}: المبيعات ${Math.round(report.sales.month.cur).toLocaleString("en-US")} ر.س${ach}`,
    entity: { type: "library_file", id: file.id } })).written;
  return { month, file, notified };
}
