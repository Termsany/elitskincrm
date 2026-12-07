import { createHash } from "node:crypto";
import { query } from "@/lib/db";
import { enrichedVisits, oneVisitPerDoctorDay, summarize, UUID_RE, type EVisit } from "@/lib/visit-intel";
import { countedPlan, itemDone, planAdherence } from "@/lib/rep-metrics";
import { isDoneStatus, visitStatusLabel } from "@/lib/visit-workflow";
import { visitCompetitors } from "@/lib/competitors";

const BAND: Record<string, string> = { excellent: "ممتازة", good: "جيدة", weak: "ضعيفة" };
const REACT: Record<string, string> = { interested: "مهتم", neutral: "محايد", not_interested: "غير مهتم" };

export async function reportData(from: string, to: string, repId?: string) {
  const visits = oneVisitPerDoctorDay(await enrichedVisits({ from, to, repId }));
  const s = summarize(visits);
  const adh = await planAdherence(from, to, repId && UUID_RE.test(repId) ? [repId] : undefined);
  const repName = repId ? (await query(`SELECT name FROM users WHERE id=$1`, [repId])).rows[0]?.name || "" : "";
  // a rep with a plan but no visit in the period still needs his name in the report
  const names = adh.length ? new Map((await query<{ id: string; name: string }>(`SELECT id::text id, name FROM users WHERE id = ANY($1::uuid[])`, [adh.map(x => x.rep_id)])).rows.map(r => [r.id, r.name])) : new Map<string, string>();
  return { from, to, repId: repId || "", repName, visits, ...s, adherence: adh.map(x => ({ ...x, rep_name: names.get(x.rep_id) || "" })) };
}

export type RangeReport = Awaited<ReturnType<typeof reportData>>;

/** Is `day` an approved leave day of the rep (same rule as rep-metrics.workDays)? */
async function onLeave(repId: string, day: string) {
  return !!(await query(`SELECT 1 FROM service_requests r WHERE r.requester_id=$1 AND r.kind='leave' AND r.status IN ('approved','completed','closed') AND $2::date BETWEEN r.start_date AND r.end_date LIMIT 1`, [repId, day])).rowCount;
}

/**
 * One rep's day for the daily report: every visit (any status, in time order, one per doctor: see oneVisitPerDoctorDay) with its samples and orders, the day's plan
 * (adherence by rep-metrics: an item is done by a done visit in its Sun–Sat week), the planned doctors he did not visit that day,
 * office time and leave. Null when the rep does not exist.
 */
export async function repDayData(day: string, repId: string) {
  if (!UUID_RE.test(repId)) return null;
  const rep = (await query<{ id: string; name: string }>(`SELECT id::text id, name FROM users WHERE id=$1`, [repId])).rows[0];
  if (!rep) return null;
  const visits = (await enrichedVisits({ from: day, to: day, repId })).sort((a, b) => a.visited_at < b.visited_at ? -1 : a.visited_at > b.visited_at ? 1 : 0);
  const ids = visits.map(v => v.id);
  const [items, adh, plan, office, leave, competitors, rides] = await Promise.all([
    ids.length ? query<{ visit_id: string; kind: string; quantity: number; name: string; approval_status: string }>(`SELECT vi.visit_id::text visit_id, vi.kind::text kind, vi.quantity, p.name, vi.approval_status
      FROM visit_items vi JOIN products p ON p.id=vi.product_id WHERE vi.visit_id = ANY($1::uuid[]) ORDER BY p.name`, [ids]) : Promise.resolve({ rows: [] }),
    planAdherence(day, day, [repId]),
    query<{ doctor_id: string; doctor_name: string; classification: string | null; clinic_name: string; city: string; done_week: boolean }>(`SELECT DISTINCT ON (d.id) d.id::text doctor_id, d.name doctor_name, d.classification,
        COALESCE(d.clinic_name,'') clinic_name, COALESCE(d.city,'') city, ${itemDone()} done_week
      FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN doctors d ON d.id=pi.doctor_id
      WHERE ${countedPlan()} AND p.user_id=$1 AND pi.planned_date=$2::date ORDER BY d.id`, [repId, day]),
    query<{ kind: string; minutes: number; from_time: string | null; to_time: string | null; note: string }>(`SELECT kind, minutes, to_char(from_time,'HH24:MI') from_time, to_char(to_time,'HH24:MI') to_time, COALESCE(note,'') note
      FROM office_time WHERE user_id=$1 AND day=$2::date ORDER BY from_time NULLS LAST, created_at`, [repId, day]),
    onLeave(repId, day),
    visitCompetitors(ids),
    // visits a coach attended on a field coaching ride
    ids.length ? query<{ visit_id: string; coach: string }>(`SELECT cv.visit_id::text visit_id, u.name coach FROM coaching_ride_visits cv JOIN coaching_rides r ON r.id=cv.ride_id JOIN users u ON u.id=r.coach_id
      WHERE cv.visit_id = ANY($1::uuid[])`, [ids]) : Promise.resolve({ rows: [] as Array<{ visit_id: string; coach: string }> }),
  ]);
  const byVisit = new Map<string, { samples: Array<{ name: string; quantity: number }>; orders: Array<{ name: string; quantity: number; status: string }> }>();
  for (const it of items.rows) {
    const x = byVisit.get(it.visit_id) || byVisit.set(it.visit_id, { samples: [], orders: [] }).get(it.visit_id)!;
    if (it.kind === "sample") x.samples.push({ name: it.name, quantity: it.quantity });
    else if (it.kind === "order") x.orders.push({ name: it.name, quantity: it.quantity, status: it.approval_status });
  }
  const all = visits.map(v => ({ ...v, sampleItems: byVisit.get(v.id)?.samples || [], orderItems: byVisit.get(v.id)?.orders || [], competitors: competitors.get(v.id) || [], coach: rides.rows.find(r => r.visit_id === v.id)?.coach || null }));
  const day1 = oneVisitPerDoctorDay(all, (k, x) => {
    k.sampleItems = [...k.sampleItems, ...x.sampleItems]; k.orderItems = [...k.orderItems, ...x.orderItems];
    k.competitors = [...k.competitors, ...x.competitors.filter(c => !k.competitors.some(y => y.name === c.name))]; k.coach ||= x.coach;
  });
  const done = day1.filter(v => isDoneStatus(v.status));
  const visitedToday = new Set(done.map(v => v.doctor_id));
  const clsOrder = (c: string | null) => ({ A: 0, B: 1, C: 2 } as Record<string, number>)[(c || "").toUpperCase()] ?? 3;
  const planned = plan.rows.map(p => ({ ...p, visited: visitedToday.has(p.doctor_id) })).sort((a, b) => clsOrder(a.classification) - clsOrder(b.classification) || a.doctor_name.localeCompare(b.doctor_name, "ar"));
  const summary = summarize(day1);
  const classes = { A: 0, B: 0, C: 0, other: 0 };
  for (const id of visitedToday) { const c = (done.find(v => v.doctor_id === id)?.classification || "").toUpperCase(); if (c === "A" || c === "B" || c === "C") classes[c]++; else classes.other++; }
  return {
    day, rep, leave,
    visits: day1,
    kpi: summary.kpi, bands: summary.bands, classes,
    sampleUnits: items.rows.filter(i => i.kind === "sample").reduce((a, i) => a + i.quantity, 0),
    adherence: { planned: adh[0]?.planned ?? 0, done: adh[0]?.done ?? 0 },
    planned, missed: planned.filter(p => !p.visited),
    first: done[0]?.hm ?? null, last: done[done.length - 1]?.hm ?? null,
    office: office.rows,
  };
}
export type RepDayReport = NonNullable<Awaited<ReturnType<typeof repDayData>>>;

export async function buildWorkbook(d: RangeReport) {
  const ExcelJS = await import("exceljs");
  const wb = new ExcelJS.Workbook(); wb.creator = "Elite Skin CRM"; wb.created = new Date();
  const NAVY = "FF10484F", LIGHT = "FFE8F4F3";
  const head = (ws: any, cols: Array<[string, number]>) => {
    ws.columns = cols.map(([header, width]) => ({ header, width }));
    const r = ws.getRow(1); r.font = { bold: true, color: { argb: "FFFFFFFF" } }; r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } }; r.alignment = { vertical: "middle", horizontal: "center", wrapText: true }; r.height = 22;
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  };
  const planned = d.adherence.reduce((a, x) => a + x.planned, 0), done = d.adherence.reduce((a, x) => a + x.done, 0);
  const s1 = wb.addWorksheet("ملخص", { views: [{ rightToLeft: true }] });
  s1.columns = [{ width: 34 }, { width: 22 }];
  s1.addRow([`تقرير الزيارات — Elite Skin`]).font = { bold: true, size: 16, color: { argb: NAVY } };
  s1.addRow([`الفترة: ${d.from} ← ${d.to}${d.repName ? ` · المندوب: ${d.repName}` : " · كل الفريق"}`]).font = { color: { argb: "FF64748B" } };
  s1.addRow([]);
  const k = d.kpi;
  const rows: Array<[string, string | number]> = [["عدد الزيارات", k.visits], ["عدد الأطباء", k.doctors], ["عدد العيادات", k.clinics], ["متوسط جودة الزيارة (من 100)", k.avgQuality],
    ["زيارات ممتازة / جيدة / ضعيفة", `${d.bands.excellent} / ${d.bands.good} / ${d.bands.weak}`], ["الالتزام بالخطة المعتمدة", planned ? `${done}/${planned} (${Math.round(done / planned * 100)}%)` : "—"],
    ["زيارات ضمن الخطة", `${k.plannedPct}%`], ["تنبيهات مهمة (موقع / تسجيل جماعي)", k.redFlags], ["منتجات معروضة", k.presented], ["نسبة الاهتمام بالمنتجات", `${k.positivePct}%`],
    ["دقائق عرض البروشورات", k.detailMin], ["عينات", k.samples], ["طلبات", k.orders], ["زيارات فيها متابعة", k.followups], ["زيارات مؤجلة", k.postponed], ["زيارات ملغاة", k.cancelled]];
  for (const [a, b] of rows) { const r = s1.addRow([a, b]); r.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: LIGHT } }; r.getCell(1).font = { bold: true }; r.getCell(2).alignment = { horizontal: "center" }; }
  const s2 = wb.addWorksheet("المناديب", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  head(s2, [["المندوب", 22], ["الزيارات", 10], ["أطباء", 10], ["متوسط الجودة", 13], ["من الخطة %", 12], ["الالتزام بالخطة", 16], ["تنبيهات", 10], ["عينات", 9], ["اهتمام بالمنتجات %", 16], ["دقائق عرض", 12]]);
  for (const r of d.reps) { const a = d.adherence.find(x => x.rep_id === r.rep_id); s2.addRow([r.rep_name, r.visits, r.doctors, r.avgQuality, r.plannedPct, a ? `${a.done}/${a.planned}` : "—", r.redFlags, r.samples, r.positivePct, r.detailMin]); }
  const s3 = wb.addWorksheet("الزيارات", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  head(s3, [["التاريخ", 12], ["الوقت", 8], ["المندوب", 18], ["الطبيب", 22], ["التصنيف", 8], ["العيادة", 22], ["المدينة", 12], ["الحالة", 10], ["في الخطة", 9], ["الجودة", 8], ["التقييم", 9], ["المنتجات وردود الفعل", 36], ["عرض (ث)", 9], ["عينات", 7], ["طلبات", 7], ["متابعة", 12], ["الملاحظات", 40], ["تنبيهات", 40], ["دقة GPS (م)", 10], ["بعد عن العيادة (م)", 14]]);
  for (const v of [...d.visits].sort((a, b) => a.visited_at < b.visited_at ? -1 : 1)) {
    const r = s3.addRow([v.day, v.hm, v.rep_name, v.doctor_name, v.classification || "", v.clinic_name, v.city, visitStatusLabel(v.status), v.planned ? "نعم" : "لا",
      v.score ?? "", v.band ? BAND[v.band] : "", v.presented.map(p => `${p.name} (${REACT[p.reaction] || p.reaction || "—"})`).join("، "), v.detail_sec, v.samples, v.orders, v.follow_up_at || "", v.notes, v.flags.map(f => f.label).join(" · "), v.accuracy_m !== null ? Math.round(v.accuracy_m) : "", v.distance_m ?? ""]);
    r.alignment = { vertical: "top", wrapText: true };
    if (v.band) r.getCell(11).font = { bold: true, color: { argb: v.band === "excellent" ? "FF047857" : v.band === "good" ? "FFB45309" : "FFB91C1C" } };
    if (v.flags.some(f => f.tone === "red")) r.getCell(18).font = { color: { argb: "FFB91C1C" }, bold: true };
  }
  const s4 = wb.addWorksheet("المنتجات", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  head(s4, [["المنتج", 26], ["مرات العرض", 12], ["مهتم", 9], ["محايد", 9], ["أخرى", 9], ["نسبة الاهتمام %", 15], ["مناديب عرضوه", 14]]);
  for (const p of d.products) s4.addRow([p.name, p.total, p.interested, p.neutral, p.other, p.positivePct, p.reps]);
  const flagged = d.visits.filter((v: EVisit) => v.flags.some(f => f.tone === "red"));
  const s5 = wb.addWorksheet("التنبيهات", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  head(s5, [["التاريخ", 12], ["الوقت", 8], ["المندوب", 18], ["الطبيب", 22], ["العيادة", 22], ["التنبيه", 60]]);
  for (const v of flagged) s5.addRow([v.day, v.hm, v.rep_name, v.doctor_name, v.clinic_name, v.flags.filter(f => f.tone === "red").map(f => f.label).join(" · ")]);
  if (!flagged.length) s5.addRow(["لا توجد تنبيهات مهمة في هذه الفترة ✓"]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const reportFileName = (from: string, to: string, repName: string) => `تقرير الزيارات ${from === to ? from : `${from} إلى ${to}`}${repName ? ` - ${repName}` : ""}.xlsx`;

export async function saveReportToLibrary(ownerId: string, buf: Buffer, name: string, key: string, visibility: "private" | "team" = "private") {
  const r = await query(`INSERT INTO library_files(owner_id,name,folder,description,mime,size_bytes,data,sha256,visibility,source_kind,source_id)
    VALUES($1,$2,'تقارير الزيارات',$3,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',$4,$5,$6,$7,'visit_report',$8) RETURNING id`,
    [ownerId, name, "تقرير مولّد تلقائيًا من صفحة الزيارات", buf.length, buf, createHash("sha256").update(buf).digest("hex"), visibility, key]);
  return r.rows[0].id as string;
}
