import { createHash } from "node:crypto";
import { query } from "@/lib/db";
import { activeReps } from "@/lib/reps";
import { notify } from "@/lib/notifications/notify";
import { pdfAssets, renderPdfs } from "@/lib/pdf-render";
import { repDayData, reportData, type RepDayReport } from "@/lib/visit-report";
import { arDay, rangeFooter, rangeHtml, repDayFooter, repDayHtml } from "@/lib/visit-report-html";

/** The library folder («collection») of the daily rep reports. */
export const DAILY_FOLDER = "التقارير اليومية";
export const DAILY_SOURCE = "visit_daily_report";
/** Library link to one day's reports (the folder, searched by the day in the file names). */
export const dailyLibraryUrl = (day: string) => `/library?folder=${encodeURIComponent(DAILY_FOLDER)}&q=${day}`;
export const dailyFileName = (day: string, repName: string) => `تقرير يوم ${day} - ${repName}.pdf`;

/**
 * Does a rep get a report for the day? Always when he visited or had a plan (an empty plan day is worth a page);
 * never on approved leave otherwise; on the weekend (Fri/Sat) only when he logged office time; on any other work day yes,
 * so a day with nothing recorded is on paper too.
 */
export function dailyReportWanted(x: { visits: number; planned: number; office: number; leave: boolean; weekend: boolean }) {
  if (x.visits > 0 || x.planned > 0) return true;
  if (x.leave) return false;
  if (x.weekend) return x.office > 0;
  return true;
}
const isWeekend = (day: string) => [5, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

/** One rep's day as a PDF (the rep-day design). */
export async function repDayPdf(d: RepDayReport, at = new Date()) {
  const [buf] = await renderPdfs([{ html: repDayHtml(d, await pdfAssets(), at), footer: repDayFooter(at) }]);
  return buf;
}
/** Several days or the whole team as a PDF (the summary design). */
export async function rangePdf(from: string, to: string, repId?: string, at = new Date()) {
  const d = await reportData(from, to, repId);
  const [buf] = await renderPdfs([{ html: rangeHtml(d, await pdfAssets(), at), footer: rangeFooter(at) }]);
  return { buf, repName: d.repName };
}

/** One file per rep and day: a new run replaces the bytes of the live file (unique index of migration 091). */
export async function saveDailyFile(ownerId: string, day: string, rep: { id: string; name: string }, buf: Buffer) {
  const r = await query<{ id: string; created: boolean }>(`INSERT INTO library_files(owner_id,name,folder,description,mime,size_bytes,data,sha256,visibility,source_kind,source_id)
    VALUES($1,$2,$3,$4,'application/pdf',$5,$6,$7,'private',$8,$9)
    ON CONFLICT (source_id) WHERE source_kind='${DAILY_SOURCE}' AND deleted_at IS NULL
    DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, size_bytes=EXCLUDED.size_bytes, data=EXCLUDED.data, sha256=EXCLUDED.sha256, updated_at=now()
    RETURNING id::text id, (xmax = 0) AS created`,
    [ownerId, dailyFileName(day, rep.name), DAILY_FOLDER, `تقرير زيارات ${rep.name} ليوم ${day} — يُنشأ تلقائيًا الساعة 11:45 مساءً`, buf.length, buf,
      createHash("sha256").update(buf).digest("hex"), DAILY_SOURCE, `${day}:${rep.id}`]);
  return r.rows[0];
}

const visitsWord = (n: number) => n === 0 ? "بدون زيارات" : n === 1 ? "زيارة واحدة" : n === 2 ? "زيارتان" : n <= 10 ? `${n} زيارات` : `${n} زيارة`;

/**
 * The daily job (23:45 Riyadh): a PDF per active rep for `day` into the library folder «التقارير اليومية», then one
 * notification to the owner (role admin; the sales manager has no library). Safe to run again: files are replaced in
 * place and the notification (a daily kind) is refreshed, not duplicated.
 */
export async function runDailyReports(day: string, at = new Date()) {
  const owner = (await query<{ id: string }>(`SELECT id::text id FROM users WHERE role='admin' AND active ORDER BY created_at LIMIT 1`)).rows[0];
  if (!owner) throw new Error("no active owner account");
  const reps = await activeReps();
  const picked: RepDayReport[] = [], skipped: Array<{ id: string; name: string; reason: string }> = [];
  for (const rep of reps) {
    const d = await repDayData(day, rep.id);
    if (!d) continue;
    const done = d.kpi.visits + d.kpi.postponed + d.kpi.cancelled;
    if (dailyReportWanted({ visits: done, planned: d.planned.length, office: d.office.length, leave: d.leave, weekend: isWeekend(day) })) picked.push(d);
    else skipped.push({ id: rep.id, name: rep.name, reason: d.leave ? "leave" : "weekend" });
  }
  const assets = picked.length ? await pdfAssets() : null;
  const pdfs = await renderPdfs(picked.map(d => ({ html: repDayHtml(d, assets!, at), footer: repDayFooter(at) })));
  const files: Array<{ repId: string; repName: string; id: string; created: boolean; visits: number }> = [];
  for (let i = 0; i < picked.length; i++) {
    const d = picked[i], row = await saveDailyFile(owner.id, day, d.rep, pdfs[i]);
    files.push({ repId: d.rep.id, repName: d.rep.name, id: row.id, created: row.created, visits: d.kpi.visits });
  }
  let notified = 0;
  if (files.length) {
    const list = files.map(f => `${f.repName} (${visitsWord(f.visits)})`).join("، ");
    notified = (await notify({ kind: "visit_daily_report", to: { group: "admins" }, message: `تقارير زيارات يوم ${arDay(day)}: ${list}`,
      url: dailyLibraryUrl(day), day, refresh: true })).written;
  }
  return { day, files, skipped, notified };
}
