import { pool, query } from "@/lib/db";
import { isDone } from "@/lib/rep-metrics";
import { activeReps } from "@/lib/reps";
import { rankedDoctors } from "@/lib/doctor-suggest";
import { dueDoctors, fullWeek, isClosedDay, nextWeekStart } from "@/lib/plan-week-core";
import { monthDone } from "@/lib/plan-week";
import { frequencies } from "@/lib/rep-metrics";
import { notify } from "@/lib/notifications/notify";

const PER_DAY = 8;

type Cand = { id: string; name: string; city: string; clinic: string; score: number; reason: string };

/** Cities a rep can cover in one day. Al Ahsa, Jubail, Hafr Al-Batin and the rest are each an area of their own. */
const AREAS: Array<[RegExp, string]> = [
  [/khobar|خبر|dammam|دمام|dh?ahran|ظهران|qatif|قطيف|saihat|سيهات|tarout|تاروت/i, "الشرقية"],
  [/ahsa|hasa|أحساء|احساء|hofuf|هفوف|mubarraz|مبرز/i, "الأحساء"], [/jubail|جبيل/i, "الجبيل"], [/hafr|حفر/i, "حفر الباطن"],
  [/riyadh|رياض/i, "الرياض"], [/jedd?ah|جد[هة]/i, "جدة"],
];
export const areaOf = (city: string) => { const c = (city || "").trim(); return AREAS.find(([re]) => re.test(c))?.[1] ?? c.toLowerCase().replace(/^al[\s-]*/, "").replace(/^ال/, ""); };

/**
 * Pure: spread picked doctors over the days, one area a day (see AREAS), each clinic kept on one day, the area with the
 * most important doctors first. An area that finds no free day is left out. `room` is the free slots per day.
 */
export function distribute<T extends Cand>(c: T[], days: string[], room: number[] | number = PER_DAY) {
  const cap = days.map((_, i) => Array.isArray(room) ? room[i] ?? 0 : room);
  const weight = new Map<string, number>();
  for (const x of c) weight.set(areaOf(x.city), (weight.get(areaOf(x.city)) || 0) + x.score);
  const groups = new Map<string, T[]>();
  for (const x of [...c].sort((a, b) => (weight.get(areaOf(b.city))! - weight.get(areaOf(a.city))!) || areaOf(a.city).localeCompare(areaOf(b.city), "ar")
    || a.city.localeCompare(b.city, "ar") || a.clinic.localeCompare(b.clinic, "ar") || b.score - a.score)) {
    const k = `${areaOf(x.city)}::${x.city}::${x.clinic}`; groups.set(k, [...(groups.get(k) || []), x]);
  }
  const out: Array<T & { date: string }> = []; let d = 0, n = 0, area = "";
  const next = () => { d++; n = 0; };
  while (d < days.length && cap[d] <= 0) next();
  for (const g of groups.values()) {
    if (d >= days.length) break;
    // a new area never shares a day with another one
    const a = areaOf(g[0].city);
    if (n && a !== area) { next(); while (d < days.length && cap[d] <= 0) next(); if (d >= days.length) break; }
    area = a;
    // a clinic that does not fit in what is left of the day starts the next day
    if (n && n + g.length > cap[d] && d < days.length - 1) { next(); while (d < days.length - 1 && cap[d] <= 0) next(); }
    for (const x of g) {
      while (d < days.length && n >= cap[d]) next();
      if (d >= days.length) break;
      out.push({ ...x, date: days[d] }); n++;
    }
  }
  return out;
}

/**
 * Fill a rep's week from the doctors he still owes visits this month (the same list as «أطباء مستحقون»), one visit per doctor:
 * days from today on, Sun–Thu plus any Fri/Sat he opened, leave days skipped. With no plan for the week a draft is created;
 * an existing draft is topped up. Plans already sent or approved are left alone.
 */
export async function buildAutoPlans(today: string, opts: { repId?: string; weekStart?: string; notify?: boolean } = {}) {
  const weekStart = opts.weekStart || nextWeekStart(today), week = fullWeek(weekStart), weekEnd = week[6];
  const reps = await activeReps(opts.repId);
  const freq = await frequencies();
  // one rep per doctor a week: a doctor already in another rep's plan, or one that another active rep visits most
  // (done visits, 90 days), is left out of this rep's draft
  const [inPlans, owners] = await Promise.all([
    query<{ doctor_id: string; rep: string }>(`SELECT DISTINCT pi.doctor_id::text, p.user_id::text rep FROM plan_items pi JOIN plans p ON p.id=pi.plan_id
      WHERE p.status::text<>'rejected' AND pi.planned_date BETWEEN $1::date AND $2::date`, [weekStart, weekEnd]),
    query<{ doctor_id: string; rep: string }>(`SELECT DISTINCT ON (v.doctor_id) v.doctor_id::text, v.sales_rep_id::text rep FROM visits v
      JOIN users u ON u.id=v.sales_rep_id AND u.role='sales_rep' AND u.active
      WHERE ${isDone("v")} AND v.visited_at > now() - interval '90 days' GROUP BY v.doctor_id, v.sales_rep_id ORDER BY v.doctor_id, count(*) DESC, max(v.visited_at) DESC`),
  ]);
  const takenBy = new Map<string, Set<string>>();
  const take = (doc: string, rep: string) => takenBy.set(doc, (takenBy.get(doc) || new Set()).add(rep));
  for (const r of inPlans.rows) take(r.doctor_id, r.rep);
  const ownerOf = new Map(owners.rows.map(r => [r.doctor_id, r.rep]));
  const mine = (doc: string, rep: string) => ![...(takenBy.get(doc) || [])].some(r => r !== rep) && (ownerOf.get(doc) ?? rep) === rep;
  const month = (weekStart > today ? weekStart : today).slice(0, 7);
  const created: Array<{ rep: string; plan_id: string; visits: number }> = [], skipped: Array<{ rep: string; why: string }> = [];
  for (const rep of reps) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // per-rep lock (same key as adding a visit and approval): the button and the Thursday job can run together
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1::text))", [rep.id]);
      const plans = (await client.query(`SELECT id, status::text status FROM plans WHERE user_id=$1 AND status::text<>'rejected' AND period_start<=$3::date AND period_end>=$2::date
        ORDER BY (status::text='draft') DESC, period_start`, [rep.id, weekStart, weekEnd])).rows as Array<{ id: string; status: string }>;
      const draft = plans.find(p => p.status === "draft");
      if (plans.length && !draft) { await client.query("ROLLBACK"); skipped.push({ rep: rep.name, why: "لديه خطة لهذا الأسبوع" }); continue; }
      const [opened, leave, inWeek] = await Promise.all([
        client.query("SELECT day::text d FROM plan_open_days WHERE user_id=$1 AND day BETWEEN $2::date AND $3::date", [rep.id, weekStart, weekEnd]),
        client.query("SELECT start_date::text s, end_date::text e FROM service_requests WHERE requester_id=$1 AND kind='leave' AND status IN ('approved','completed','closed','pending') AND start_date<=$3::date AND end_date>=$2::date", [rep.id, weekStart, weekEnd]),
        client.query(`SELECT pi.doctor_id, pi.planned_date::text d FROM plan_items pi JOIN plans p ON p.id=pi.plan_id
          WHERE p.user_id=$1 AND p.status::text<>'rejected' AND pi.planned_date BETWEEN $2::date AND $3::date`, [rep.id, weekStart, weekEnd]),
      ]);
      const open = new Set(opened.rows.map(r => r.d as string));
      const days = week.filter(d => d >= today && (!isClosedDay(d) || open.has(d)) && !leave.rows.some(l => l.s <= d && l.e >= d));
      if (!days.length) { await client.query("ROLLBACK"); skipped.push({ rep: rep.name, why: "لا توجد أيام عمل متاحة في هذا الأسبوع" }); continue; }
      const planned = new Map<string, string>(inWeek.rows.map(r => [r.doctor_id as string, r.d as string]));
      const room = days.map(d => Math.max(0, PER_DAY - inWeek.rows.filter(r => r.d === d).length));
      const [ranked, done] = await Promise.all([rankedDoctors(rep.id, weekEnd), monthDone(rep.id, month, today)]);
      const due = dueDoctors(ranked, done, freq, planned).filter(d => !d.planned && mine(d.doctor_id, rep.id))
        .map(d => ({ id: d.doctor_id, name: d.name, city: d.city || "", clinic: d.clinic, score: d.score, reason: d.reason }));
      const items = distribute(due.slice(0, room.reduce((a, b) => a + b, 0)), days, room);
      if (!items.length) { await client.query("ROLLBACK"); skipped.push({ rep: rep.name, why: draft ? "الخطة ممتلئة أو لا يوجد أطباء مستحقون" : "لا يوجد أطباء مستحقون" }); continue; }
      const planId = draft?.id || (await client.query<{ id: string }>(`INSERT INTO plans(user_id, period, period_start, period_end, status, suggested) VALUES($1,'weekly',$2,$3,'draft',true) RETURNING id`, [rep.id, weekStart, weekEnd])).rows[0].id;
      for (const x of items) await client.query(`INSERT INTO plan_items(plan_id, doctor_id, planned_date, note, priority, sort_order, suggested)
        VALUES($1,$2,$3,$4,$5,COALESCE((SELECT max(sort_order)+1 FROM plan_items WHERE plan_id=$1),0),true)`, [planId, x.id, x.date, x.reason, x.score >= 80 ? "high" : "medium"]);
      await client.query("UPDATE plans SET period_start=LEAST(period_start,$2::date), period_end=GREATEST(period_end,$3::date), updated_at=now() WHERE id=$1", [planId, weekStart, weekEnd]);
      if (opts.notify) await notify({ kind: "plan_draft", to: rep.id, planId, once: true, message: `مسودة خطة الأسبوع القادم جاهزة: ${items.length} زيارة — راجعها وأرسلها للاعتماد` }, client);
      await client.query("COMMIT");
      for (const x of items) take(x.id, rep.id);
      created.push({ rep: rep.name, plan_id: planId, visits: items.length });
    } catch (e) { await client.query("ROLLBACK").catch(() => {}); console.error("auto plan", rep.name, e); skipped.push({ rep: rep.name, why: "خطأ" }); } finally { client.release(); }
  }
  return { weekStart, weekEnd, created, skipped };
}

/**
 * «تراجع عن الاقتراح»: remove the suggested visits from the rep's own draft (visits he added himself stay).
 * A plan the suggestion created is removed too once nothing is left in it. Only while the plan is a draft or sent back for changes (a plan sent back is kept even when emptied).
 */
export async function undoAutoPlan(repId: string, planId: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1::text))", [repId]);
    const p = (await client.query<{ status: string; suggested: boolean }>("SELECT status::text status, suggested FROM plans WHERE id=$1 AND user_id=$2 FOR UPDATE", [planId, repId])).rows[0];
    if (!p) { await client.query("ROLLBACK"); return { ok: false as const, error: "الخطة غير موجودة" }; }
    if (p.status !== "draft" && p.status !== "needs_revision") { await client.query("ROLLBACK"); return { ok: false as const, error: p.status === "pending" ? "الخطة بانتظار الاعتماد — اسحبها للتعديل أولًا" : "اعتُمدت الخطة، فلا يمكن التراجع عن الاقتراح" }; }
    const removed = (await client.query("DELETE FROM plan_items WHERE plan_id=$1 AND suggested", [planId])).rowCount || 0;
    let planRemoved = false;
    if (p.status === "draft" && p.suggested && !(await client.query("SELECT 1 FROM plan_items WHERE plan_id=$1 LIMIT 1", [planId])).rowCount) {
      await client.query("DELETE FROM plans WHERE id=$1", [planId]); planRemoved = true;
    }
    await client.query("COMMIT");
    return { ok: true as const, removed, planRemoved };
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; } finally { client.release(); }
}

/** Thursday (reminder worker): tell each rep with no plan for next week that it is waiting for him. Nothing is filled in for him. */
export async function remindMissingPlans(today: string) {
  const ws = nextWeekStart(today), we = fullWeek(ws)[6];
  const reps = await activeReps();
  const sent: string[] = [];
  for (const rep of reps) {
    const has = (await query("SELECT 1 FROM plans WHERE user_id=$1 AND status::text<>'rejected' AND period_start<=$3::date AND period_end>=$2::date LIMIT 1", [rep.id, ws, we])).rowCount;
    if (has) continue;
    if ((await notify({ kind: "plan_remind", to: rep.id, message: "خطة الأسبوع القادم لم تُعدّ بعد — أعدّها وأرسلها للاعتماد", url: `/plans?start=${ws}`, day: today })).written) sent.push(rep.name);
  }
  return { weekStart: ws, reminded: sent };
}
