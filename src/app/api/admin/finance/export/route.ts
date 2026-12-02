import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getCurrentUser } from "@/lib/session";
import { computeFinance, loadInput, riyadhToday } from "@/lib/finance";

const DAY = /^20\d\d-\d\d-\d\d$/;
type Col = [header: string, key: string, width?: number, money?: boolean];

/** Excel of the sales page: sales by product, by client, and the sales invoices. Profit, costs and receivables live in «المالية». */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin" || user.manager) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const from = sp.get("from") || "", to = sp.get("to") || "", section = sp.get("section") || "sales";
  if (section !== "sales") return NextResponse.json({ error: "التقارير المالية في «المالية»" }, { status: 404 });
  if (!DAY.test(from) || !DAY.test(to) || from > to) return NextResponse.json({ error: "فترة غير صحيحة" }, { status: 400 });
  const f = computeFinance(await loadInput(riyadhToday()), from, to);
  const wb = new ExcelJS.Workbook(); wb.creator = "Elite Skin CRM";
  const sheet = (name: string, cols: Col[], rows: Array<Record<string, unknown>>, totals?: string[]) => {
    const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
    ws.columns = cols.map(([header, key, width]) => ({ header, key, width: width || 16 }));
    for (const r of rows) ws.addRow(r);
    const h = ws.getRow(1); h.font = { bold: true, color: { argb: "FFFFFFFF" } }; h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF10484F" } }; h.height = 22;
    for (const [, key, , money] of cols) if (money) ws.getColumn(key).numFmt = "#,##0.00";
    if (totals && rows.length) { const t: Record<string, unknown> = { [cols[0][1]]: "الإجمالي" }; for (const k of totals) t[k] = rows.reduce((s, r) => s + (Number(r[k]) || 0), 0); ws.addRow(t).font = { bold: true }; }
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  };
  sheet("المبيعات حسب المنتج", [["المنتج", "name", 40], ["الكمية", "qty", 10], ["صافي المبيعات", "net", 14, true], ["عدد الفواتير", "invoices", 10]], f.salesByProduct, ["qty", "net"]);
  sheet("المبيعات حسب العميل", [["العميل", "name", 46], ["المدينة", "city", 14], ["صافي المبيعات", "net", 14, true], ["الحصة %", "share", 10], ["الفواتير", "n", 10], ["آخر فاتورة", "last", 12]], f.salesByClient, ["net", "n"]);
  sheet("فواتير البيع", [["رقم", "no", 10], ["التاريخ", "date", 12], ["العميل", "party", 44], ["الفرع", "branch", 10], ["الصافي", "net", 14, true], ["الضريبة", "tax", 12, true], ["الإجمالي", "total", 14, true], ["المرتجع", "refund", 12, true]],
    f.sales, ["net", "tax", "total", "refund"]);
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buf as ArrayBuffer), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="sales-${from}_${to}.xlsx"` } });
}
