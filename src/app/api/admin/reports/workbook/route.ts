import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { REPORT_ORDER, findReport, getReportRows, type Col, type ReportDef } from "@/lib/report-extra";
import { hubSummary, parseHub, prevOf } from "@/lib/report-hub";
import { riyadhToday } from "@/lib/riyadh-day";
import { PURPOSE_LABELS } from "@/lib/visit-entry";
import { visitStatusLabel } from "@/lib/visit-workflow";

const APPROVAL: Record<string, string> = { pending: "بانتظار الموافقة", approved: "معتمد", rejected: "مرفوض" };
const PURPOSE: Record<string, string> = PURPOSE_LABELS;
const NAVY = "FF10484F", SOFT = "FFE6F4F2", BORDER = "FFDDE6E6";

// Excel date serial in Riyadh local time (so Excel shows the same clock time people saw).
function riyadhDate(v: unknown): Date | null {
  if (!v) return null;
  const d = new Date(String(v)); if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 3 * 3600 * 1000);
}
function cellValue(c: Col, v: unknown): unknown {
  if (v === null || v === undefined || v === "") return null;
  switch (c.type) {
    case "datetime": return riyadhDate(v);
    case "date": { const s = String(v).slice(0, 10); return /^\d{4}-\d\d-\d\d$/.test(s) ? new Date(`${s}T00:00:00Z`) : s; }
    case "int": case "money": return Number(v);
    case "pct": return Number(v) / 100;
    case "status": return visitStatusLabel(String(v));
    case "approval": return APPROVAL[String(v)] || String(v);
    case "purpose": return PURPOSE[String(v)] || String(v);
    default: return String(v);
  }
}
const numFmt = (c: Col) => c.type === "datetime" ? "yyyy-mm-dd hh:mm" : c.type === "date" ? "yyyy-mm-dd" : c.type === "money" ? "#,##0" : c.type === "pct" ? "0%" : c.type === "int" ? "0" : undefined;
const width = (c: Col) => c.type === "datetime" ? 17 : c.type === "date" ? 12 : c.type === "int" || c.type === "pct" ? 11 : c.type === "money" ? 14 : /notes|note|issues|presented_products|products|approval_note/.test(c.key) ? 40 : 20;

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const today = riyadhToday(), f = parseHub(new URL(req.url).searchParams, today), prev = prevOf(f);
  const defs = REPORT_ORDER.map(findReport) as ReportDef[];
  const filters = [
    f.repId ? `المندوب: ${(await query<{ name: string }>("SELECT name FROM users WHERE id=$1", [f.repId])).rows[0]?.name || "—"}` : "",
    f.city ? `المدينة: ${f.city}` : "",
  ].filter(Boolean);

  const ExcelJS = await import("exceljs");
  const wb = new ExcelJS.Workbook(); wb.creator = "Elite Skin CRM"; wb.created = new Date();

  // Summary sheet: the same indicators as the hub's «الملخص» tab.
  const s = await hubSummary(f, today, !!user.manager);
  const ws = wb.addWorksheet("الملخص", { views: [{ rightToLeft: true }] });
  ws.addRow(["تقرير Elite Skin CRM"]).font = { bold: true, size: 16, color: { argb: NAVY } };
  ws.addRow([`الفترة: ${f.from} إلى ${f.to}`, `المقارنة بـ: ${prev.from} إلى ${prev.to}`]);
  ws.addRow([filters.length ? filters.join(" · ") : "كل المناديب والمدن"]);
  ws.addRow([]);
  const h = ws.addRow(["المؤشر", "الفترة الحالية", "الفترة السابقة", "التغيير", "المستهدف"]);
  h.eachCell(c => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } }; });
  for (const k of s.kpis) {
    const scale = k.unit === "pct" ? 100 : 1;
    const r = ws.addRow([k.label, k.value / scale, k.prev === null ? null : k.prev / scale, k.prev ? (k.value - k.prev) / Math.abs(k.prev) : null, k.target === null ? null : k.target / scale]);
    const fmt = k.unit === "sar" ? "#,##0" : k.unit === "pct" ? "0%" : "0";
    for (const i of [2, 3, 5]) r.getCell(i).numFmt = fmt;
    r.getCell(4).numFmt = "+0%;-0%;0%";
  }
  if (s.decisions.length) {
    ws.addRow([]);
    ws.addRow(["ما يحتاج إلى قرار"]).font = { bold: true };
    for (const d of s.decisions) ws.addRow([d.text, d.detail, d.action || ""]);
  }
  ws.addRow([]);
  ws.addRow(["الأوراق في الملف:"]).font = { bold: true };
  for (const d of defs) ws.addRow([d.label, d.hint]);
  ws.getColumn(1).width = 34; ws.getColumn(2).width = 22; ws.getColumn(3).width = 22; ws.getColumn(4).width = 12; ws.getColumn(5).width = 14;

  for (const def of defs) {
    const rows = await getReportRows(def.id, f);
    const sheet = wb.addWorksheet(def.label.slice(0, 31), { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
    const head = sheet.addRow(def.columns.map(c => c.label)); head.height = 24;
    head.eachCell(c => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } }; c.alignment = { vertical: "middle", horizontal: "center", wrapText: true }; });
    for (const r of rows) sheet.addRow(def.columns.map(c => cellValue(c, r[c.key])));
    def.columns.forEach((c, i) => {
      const col = sheet.getColumn(i + 1); col.width = width(c);
      const fmt = numFmt(c); if (fmt) col.numFmt = fmt;
    });
    sheet.eachRow((row, n) => { if (n > 1) row.eachCell(c => { c.alignment = { vertical: "top", wrapText: true }; c.border = { bottom: { style: "thin", color: { argb: BORDER } } }; }); });
    if (rows.length) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: def.columns.length } };
    else sheet.addRow(["لا توجد بيانات في هذه الفترة"]);
  }

  const buf = await wb.xlsx.writeBuffer();
  const name = `elite-crm-report-${f.from}_${f.to}.xlsx`;
  return new NextResponse(buf as unknown as BodyInit, {
    headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" },
  });
}
