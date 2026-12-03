import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { pool, query } from "@/lib/db";
import { planSync, readDoctorSheet, SheetError, type Existing } from "@/lib/doctor-sync";
import { applyPlan, HISTORY } from "@/lib/doctor-import-apply";

export const runtime = "nodejs";
const MAX = 10 * 1024 * 1024;
const BIG = 0.3; // removing more than this share of active doctors needs an explicit confirmation
async function admin() { const u = await getCurrentUser(); return u && u.role === "admin" && !u.manager ? u : null; }

/** Template to fill in (GET). */
export async function GET(req: Request) {
  if (!await admin()) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (new URL(req.url).searchParams.get("history") === "1") {
    const h = await query(`SELECT i.id, i.file_name, i.summary, i.created_at, i.undone_at, u.name actor,
        i.undone_at IS NULL AND i.id = (SELECT id FROM doctor_imports ORDER BY created_at DESC LIMIT 1) can_undo
      FROM doctor_imports i LEFT JOIN users u ON u.id=i.actor_id ORDER BY i.created_at DESC LIMIT 10`);
    return NextResponse.json({ imports: h.rows });
  }
  const ExcelJS = await import("exceljs");
  const wb = new ExcelJS.Workbook(); wb.creator = "Elite Skin CRM";
  const ws = wb.addWorksheet("الأطباء", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  const head = ["اسم الطبيب", "العيادة", "المدينة", "التخصص", "التصنيف", "الجوال", "البريد", "المعرف"];
  const h = ws.addRow(head); h.eachCell(c => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF10484F" } }; });
  const rows = await query<{ id: string; name: string; clinic_name: string; city: string; specialty: string; classification: string; phone: string; email: string }>(
    "SELECT id,name,clinic_name,city,specialty,classification,phone,email FROM doctors WHERE COALESCE(status,'active')='active' AND merged_into IS NULL ORDER BY clinic_name,name");
  for (const d of rows.rows) ws.addRow([d.name, d.clinic_name, d.city, d.specialty, d.classification, d.phone, d.email, d.id]);
  [26, 26, 14, 16, 9, 15, 24, 38].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(buf as unknown as BodyInit, { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="doctors-list-${new Date().toISOString().slice(0, 10)}.xlsx"`, "cache-control": "no-store" } });
}

/** Upload: ?apply=1 writes the changes, otherwise only returns what would change. */
export async function POST(req: Request) {
  const u = await admin(); if (!u) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const apply = sp.get("apply") === "1";
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size) return NextResponse.json({ error: "اختر ملف إكسل" }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: "الملف أكبر من 10MB" }, { status: 400 });
  if (!/\.xlsx$/i.test(file.name)) return NextResponse.json({ error: "يجب أن يكون الملف بصيغة .xlsx (احفظه من إكسل كـ Excel Workbook)" }, { status: 400 });

  const ExcelJS = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  let sheet: ReturnType<typeof readDoctorSheet>;
  try { await wb.xlsx.load(await file.arrayBuffer()); sheet = readDoctorSheet(wb); }
  catch (e) { return NextResponse.json({ error: e instanceof SheetError ? e.message : "تعذرت قراءة الملف — تأكد أنه ملف إكسل سليم" }, { status: 400 }); }
  if (!sheet.rows.length) return NextResponse.json({ error: "الملف لا يحتوي على أطباء" }, { status: 400 });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (apply) await client.query("LOCK TABLE doctors IN SHARE ROW EXCLUSIVE MODE");
    const ex = await client.query<Existing>("SELECT id,name,clinic_name,city,specialty,classification,phone,email,COALESCE(status,'active') status FROM doctors WHERE merged_into IS NULL");
    const plan = planSync(sheet.rows, ex.rows);
    const removeIds = plan.remove.map(d => d.id);
    const hist = removeIds.length ? await client.query<{ id: string }>(
      `SELECT d.id FROM unnest($1::uuid[]) d(id) WHERE ${HISTORY.map(t => `EXISTS (SELECT 1 FROM ${t} x WHERE x.doctor_id=d.id)`).join(" OR ")}`, [removeIds]) : { rows: [] };
    const keepHistory = new Set(hist.rows.map(r => r.id));
    const activeNow = ex.rows.filter(d => d.status === "active").length;
    const summary = {
      sheet: sheet.sheet, rows: sheet.rows.length, skipped: sheet.skipped, duplicates: plan.duplicates,
      add: plan.add.length, update: plan.update.length, same: plan.same, activeNow,
      archive: plan.remove.filter(d => keepHistory.has(d.id)).length, delete: plan.remove.filter(d => !keepHistory.has(d.id)).length,
      sample: {
        add: plan.add.slice(0, 50).map(r => ({ name: r.name, clinic: r.clinic_name, city: r.city })),
        update: plan.update.slice(0, 50).map(x => ({ name: x.row.name, clinic: x.row.clinic_name, changes: x.changes, reactivate: x.reactivate })),
        remove: plan.remove.slice(0, 80).map(d => ({ name: d.name, clinic: d.clinic_name, city: d.city, archived: keepHistory.has(d.id) })),
      },
    };
    if (!apply) { await client.query("ROLLBACK"); return NextResponse.json({ preview: true, ...summary }); }
    if (activeNow > 0 && plan.remove.length / activeNow > BIG && sp.get("confirmBig") !== "1") {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: `سيحذف الملف ${plan.remove.length} من ${activeNow} طبيب — يلزم تأكيد صريح` }, { status: 409 });
    }

    const done = await applyPlan(client, plan, keepHistory);
    const failed = done.failed;
    const who = (d: { name: string; clinic_name: string }) => ({ name: d.name, clinic: d.clinic_name });
    const report = {
      rows: summary.rows, add: done.snapshot.added.length, update: done.snapshot.updated.length, archive: summary.archive, delete: summary.delete, failed,
      names: { add: done.addedRows.map(who), archive: plan.remove.filter(d => keepHistory.has(d.id)).map(who), delete: plan.remove.filter(d => !keepHistory.has(d.id)).map(who) },
    };
    await client.query("INSERT INTO doctor_imports(actor_id,file_name,summary,snapshot) VALUES($1,$2,$3,$4)", [u.id, file.name.slice(0, 200), JSON.stringify(report), JSON.stringify(done.snapshot)]);
    await client.query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'import','doctors','excel',$2)`,
      [u.id, JSON.stringify({ file: file.name, rows: report.rows, add: report.add, update: report.update, archive: report.archive, delete: report.delete, failed })]);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, ...summary, failed });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("doctor import failed", e);
    return NextResponse.json({ error: "حدث خطأ ولم يُجرَ أي تغيير على قاعدة البيانات" }, { status: 500 });
  } finally { client.release(); }
}

