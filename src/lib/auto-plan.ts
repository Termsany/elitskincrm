import { pool, query } from "@/lib/db";
import { rankedDoctors } from "@/lib/doctor-suggest";
import { dueDoctors, fullWeek, isClosedDay, nextWeekStart } from "@/lib/plan-week-core";
import { monthDone } from "@/lib/plan-week";
import { frequencies } from "@/lib/rep-metrics";

const PER_DAY = 8;

type Cand = { id: string; name: string; city: string; clinic: string; score: number; reason: string };

/** Pure: spread picked doctors over the days, keeping each clinic/city together so a day stays in one area. `room` is the free slots per day. */
export function distribute<T extends Cand>(c: T[], days: string[], room: number[] | number = PER_DAY) {
  const cap = days.map((_, i) => Array.isArray(room) ? room[i] ?? 0 : room);
  const groups = new Map<string, T[]>();
  for (const x of [...c].sort((a, b) => a.city.localeCompare(b.city, "ar") || a.clinic.localeCompare(b.clinic, "ar") || b.score - a.score)) {
    const k = `${x.city}::${x.clinic}`; groups.set(k, [...(groups.get(k) || []), x]);
  }
  const out: Array<T & { date: string }> = []; let d = 0, n = 0;
  const next = () => { d++; n = 0; };
  while (d < days.length && cap[d] <= 0) next();
  for (const g of groups.values()) {
    if (d >= days.length) break;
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
  const reps = (await query<{ id: string; name: string }>(`SELECT id, name FROM users WHERE role='sales_rep' AND active ${opts.repId ? "AND id=$1" : ""} ORDER BY name`, opts.repId ? [opts.repId] : [])).rows;
  const freq = await frequencies();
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
      const due = dueDoctors(ranked, done, freq, planned).filter(d => !d.planned)
        .map(d => ({ id: d.doctor_id, name: d.name, city: d.city || "", clinic: d.clinic, score: d.score, reason: d.reason }));
      const items = distribute(due.slice(0, room.reduce((a, b) => a + b, 0)), days, room);
      if (!items.length) { await client.query("ROLLBACK"); skipped.push({ rep: rep.name, why: draft ? "الخطة ممتلئة أو لا يوجد أطباء مستحقون" : "لا يوجد أطباء مستحقون" }); continue; }
      const planId = draft?.id || (await client.query<{ id: string }>(`INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly',$2,$3,'draft') RETURNING id`, [rep.id, weekStart, weekEnd])).rows[0].id;
      for (const x of items) await client.query(`INSERT INTO plan_items(plan_id, doctor_id, planned_date, note, priority, sort_order)
        VALUES($1,$2,$3,$4,$5,COALESCE((SELECT max(sort_order)+1 FROM plan_items WHERE plan_id=$1),0))`, [planId, x.id, x.date, x.reason, x.score >= 80 ? "high" : "medium"]);
      await client.query("UPDATE plans SET period_start=LEAST(period_start,$2::date), period_end=GREATEST(period_end,$3::date), updated_at=now() WHERE id=$1", [planId, weekStart, weekEnd]);
      if (opts.notify) await client.query("INSERT INTO task_notifications(user_id, task_id, plan_id, kind, message, action_url) VALUES($1,NULL,$2,'plan_draft',$3,$4)",
        [rep.id, planId, `مسودة خطة الأسبوع القادم جاهزة: ${items.length} زيارة — راجعها وأرسلها للاعتماد`, `/plans?planId=${planId}`]);
      await client.query("COMMIT");
      created.push({ rep: rep.name, plan_id: planId, visits: items.length });
    } catch (e) { await client.query("ROLLBACK").catch(() => {}); console.error("auto plan", rep.name, e); skipped.push({ rep: rep.name, why: "خطأ" }); } finally { client.release(); }
  }
  return { weekStart, weekEnd, created, skipped };
}
