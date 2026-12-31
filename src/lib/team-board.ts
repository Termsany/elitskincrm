import { query } from "@/lib/db";
import { addDays } from "@/lib/fmt";
import { weekStartOf } from "@/lib/plan-week-core";
import { commitmentFor } from "@/lib/commitment";
import { FATE_AR, type Fate } from "@/lib/commitment-core";
import { countedPlan, isDone, visitDay } from "@/lib/rep-metrics";
import { enrichedVisits, todayBoard } from "@/lib/visit-intel";
import { isDoneStatus, visitStatusLabel } from "@/lib/visit-workflow";
import { freqJoin, gapSql } from "@/lib/my-alerts";
import { pausedByTeamSql, pausedSql } from "@/lib/doctor-pauses";
import { followupClosedSql } from "@/lib/followups-sql";
import { aDoctorRows } from "@/lib/owner-alerts";
import { aUnvisited, days as daysAr } from "@/lib/owner-alerts-core";
import { judgedSamples, salesOpportunities, stuckPairs } from "@/lib/doctor-stages";
import { daysBetween } from "@/lib/doctor-stage-core";
import { SAMPLE_WINDOW_DAYS } from "@/lib/sample-core";
import { decliningClients } from "@/lib/clinic-account";
import { LIST_LIMIT, OUT_OF_PLAN_DAYS, QUOTE_WAIT_DAYS, SAMPLE_WAIT_DAYS, STUCK_VISITS, planDays, tickOrder, type ActionDoctor, type DoctorKind } from "@/lib/team-board-core";

const dm = (d: string | null) => d ? `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}` : "";

/**
 * «متابعة الفريق»: one row per active rep (the house account aside) — his day (lib/home-core), this week's plan item by item
 * (lib/commitment), the done visits outside it, and his class-A doctors that are late and in no coming plan (the rule of his own
 * badge, lib/my-alerts). Sales are not here: the page reads them from /api/sales, the same figures as «المبيعات».
 */
export async function teamBoard(today: string) {
  const reps = (await query<{ id: string; name: string }>("SELECT id::text id, name FROM users WHERE role='sales_rep' AND active AND NOT house ORDER BY name")).rows;
  const ids = reps.map(r => r.id), ws = weekStartOf(today), we = addDays(ws, 6);
  if (!ids.length) return { today, week: { from: ws, to: we }, reps: [] };
  const [cm, day, late, pending] = await Promise.all([
    commitmentFor(ws, we, { repIds: ids, today, detail: true }),
    todayBoard(),
    query<{ rep_id: string; n: number }>(`
      WITH l AS (SELECT v.sales_rep_id rep_id, v.doctor_id, max(${visitDay()}) last_day FROM visits v WHERE v.sales_rep_id = ANY($1::uuid[]) AND ${isDone()} GROUP BY 1, 2)
      SELECT l.rep_id::text rep_id, count(*)::int n FROM l JOIN doctors d ON d.id=l.doctor_id ${freqJoin()}
      WHERE COALESCE(d.status,'active')='active' AND upper(btrim(d.classification))='A' AND ($2::date - l.last_day) > ${gapSql()}
        AND NOT ${pausedSql("l.rep_id", "d.id", "date_trunc('month', $2::date)::date")}
        AND NOT EXISTS (SELECT 1 FROM plan_items pi JOIN plans p ON p.id=pi.plan_id WHERE p.user_id=l.rep_id AND pi.doctor_id=d.id AND p.status::text<>'rejected' AND pi.planned_date >= $2::date)
      GROUP BY 1`, [ids, today]),
    query<{ rep_id: string; n: number }>(`SELECT pl.user_id::text rep_id, count(*)::int n FROM plan_edit_requests r JOIN plans pl ON pl.id=r.plan_id WHERE r.status='pending' AND pl.user_id = ANY($1::uuid[]) GROUP BY 1`, [ids]),
  ]);
  return { today, week: { from: ws, to: we }, reps: reps.map(r => {
    const c = cm.reps.find(x => x.rep_id === r.id), d = day.board.find(x => x.rep_id === r.id);
    return { rep_id: r.id, name: r.name,
      state: d?.state ?? "off", startedAt: d?.startedAt ?? null, lastAt: d?.lastAt ?? null, sinceMin: d?.sinceMin ?? null, openCheckins: d?.openCheckins ?? 0,
      planned: c?.planned ?? 0, done: c?.done ?? 0, due: c?.due ?? 0, outside: c?.outside ?? 0, missed: c?.missed ?? 0, unable: c?.unable ?? 0,
      ticks: tickOrder((cm.items ?? []).filter(i => i.rep_id === r.id)), days: planDays((cm.items ?? []).filter(i => i.rep_id === r.id)),
      aLate: late.rows.find(x => x.rep_id === r.id)?.n ?? 0, planEdits: pending.rows.find(x => x.rep_id === r.id)?.n ?? 0 };
  }) };
}

/** One rep's day for the sheet: today's planned visits with what became of each, the visits outside the plan, where he went and what he presented. */
export async function repDayDetail(repId: string, today: string) {
  const [cm, visits, board] = await Promise.all([commitmentFor(today, today, { repIds: [repId], today, detail: true }), enrichedVisits({ from: today, to: today, repId }), todayBoard(repId)]);
  const mine = visits.filter(v => v.rep_id === repId).sort((a, b) => a.hm.localeCompare(b.hm));
  const result = (doctorId: string, done: boolean) => {
    const v = mine.find(x => x.doctor_id === doctorId && isDoneStatus(x.status) === done) ?? mine.find(x => x.doctor_id === doctorId);
    if (!v) return "";
    if (!isDoneStatus(v.status)) return [visitStatusLabel(v.status), v.notes.slice(0, 80)].filter(Boolean).join(": ");
    const parts = [
      ...v.presented.map(p => `${p.name}${p.reaction === "interested" ? " (مهتم)" : p.reaction === "not_interested" ? " (غير مهتم)" : ""}`),
      v.samples ? "عينة" : "", v.orders ? "طلب" : "", v.follow_up_at ? `متابعة ${dm(v.follow_up_at)}` : "",
    ].filter(Boolean);
    return parts.length ? `${v.hm} · ${parts.join("، ")}` : `${v.hm} · ${v.notes.slice(0, 80) || "بلا نتيجة مسجلة"}`;
  };
  const rows: Array<{ doctor_id: string; doctor: string; fate: Fate | "outside"; label: string; result: string }> = [
    ...(cm.items ?? []).map(i => ({ doctor_id: i.doctor_id, doctor: i.doctor, fate: i.fate, label: FATE_AR[i.fate], result: result(i.doctor_id, !!i.visit_day) || (i.visit_day && i.visit_day !== today ? `تمت يوم ${dm(i.visit_day)}` : "") })),
    ...(cm.outside ?? []).map(v => ({ doctor_id: v.doctor_id, doctor: v.doctor, fate: "outside" as const, label: "خارج الخطة", result: result(v.doctor_id, true) })),
  ];
  const done = mine.filter(v => isDoneStatus(v.status)), b = board.board[0];
  return { today, rows,
    areas: [...new Set(done.map(v => v.city).filter(Boolean))], products: [...new Set(done.flatMap(v => v.presented.map(p => p.name)))],
    startedAt: b?.startedAt ?? null, lastAt: b?.lastAt ?? null, openCheckins: b?.openCheckins ?? 0, redFlags: b?.redFlags ?? 0 };
}

type Info = { id: string; name: string; clinic: string; city: string; cls: string; last_day: string | null; last_rep: string | null; last_rep_id: string | null };
/**
 * «أطباء يحتاجون تحركًا»: seven kinds, each a rule that already exists elsewhere in the app or is stated in team-board-core.
 * «عميل توقف عن الشراء» is the customer account's own rule (clinic-account decliningClients, status stopped), listed under the
 * customer's most visited doctor; a clinic that buys through a distributor counts once its invoices name it (migration 129).
 */
export async function actionDoctors(today: string, limit = LIST_LIMIT): Promise<Record<DoctorKind, { total: number; rows: ActionDoctor[] }>> {
  const [aRows, out, quote, samples, stuck, opps, declining] = await Promise.all([
    aDoctorRows(today),
    query<{ id: string }>(`SELECT d.id::text id FROM doctors d WHERE COALESCE(d.status,'active')='active' AND upper(btrim(d.classification))='A' AND NOT ${pausedByTeamSql("d.id", "$1::date")}
        AND NOT EXISTS (SELECT 1 FROM plan_items pi JOIN plans p ON p.id=pi.plan_id WHERE pi.doctor_id=d.id AND ${countedPlan()} AND pi.planned_date >= $1::date - ${OUT_OF_PLAN_DAYS})`, [today]),
    query<{ id: string; rep_id: string; rep: string; day: string; due: string | null }>(`SELECT DISTINCT ON (v.doctor_id) v.doctor_id::text id, v.sales_rep_id::text rep_id, u.name rep, ${visitDay()}::text AS day, v.follow_up_at::date::text due
      FROM visits v JOIN users u ON u.id=v.sales_rep_id AND u.active JOIN doctors d ON d.id=v.doctor_id AND COALESCE(d.status,'active')='active'
      WHERE v.outcome='quote' AND ${isDone()} AND ${visitDay()} >= $1::date - 90 AND NOT ${followupClosedSql("v")}
        AND ((v.follow_up_at IS NOT NULL AND v.follow_up_at::date < $1::date) OR (v.follow_up_at IS NULL AND ${visitDay()} <= $1::date - ${QUOTE_WAIT_DAYS}))
      ORDER BY v.doctor_id, v.visited_at DESC`, [today]),
    judgedSamples(addDays(today, -SAMPLE_WINDOW_DAYS), today, today),
    stuckPairs(today, STUCK_VISITS),
    salesOpportunities(today),
    decliningClients(null, today).catch(e => { console.error("declining clients", e); return []; }),
  ]);
  const pend = samples.list.filter(a => a.status === "pending" && daysBetween(a.last, today) >= SAMPLE_WAIT_DAYS);
  const aLate = aUnvisited(aRows, today), ready = opps.filter(o => o.type === "interest");
  const stopped = declining.filter(x => x.status === "stopped" && x.doctor_id);
  const ids = [...new Set([...aLate.map(x => x.id), ...out.rows.map(x => x.id), ...quote.rows.map(x => x.id), ...pend.map(x => x.doctor_id), ...stuck.map(x => x.doctor_id), ...ready.map(x => x.doctor_id), ...stopped.map(x => x.doctor_id!)])];
  const info = new Map((ids.length ? (await query<Info>(`
    SELECT d.id::text id, d.name, COALESCE(d.clinic_name,'') clinic, COALESCE(d.city,'') city, COALESCE(upper(btrim(d.classification)),'') cls, l.day::text last_day, l.rep last_rep, l.rep_id::text last_rep_id
    FROM doctors d LEFT JOIN LATERAL (SELECT ${visitDay()} AS day, u.name rep, u.id rep_id FROM visits v JOIN users u ON u.id=v.sales_rep_id WHERE v.doctor_id=d.id AND ${isDone()} ORDER BY v.visited_at DESC LIMIT 1) l ON true
    WHERE d.id = ANY($1::uuid[])`, [ids])).rows : []).map(d => [d.id, d]));
  const repNames = new Map((await query<{ id: string; name: string }>("SELECT id::text id, name FROM users WHERE role='sales_rep'")).rows.map(r => [r.id, r.name]));
  const row = (id: string, why: string, next: string, rep_id: string | null, rep: string | null, product: string | null = null): ActionDoctor | null => {
    const d = info.get(id); if (!d) return null;
    return { id, name: d.name, where: [d.clinic, d.city, d.cls ? `فئة ${d.cls}` : ""].filter(Boolean).join("، "), why, next, product,
      last: d.last_day ? `آخر زيارة ${dm(d.last_day)}${d.last_rep ? `، ${d.last_rep}` : ""}${product ? `، ${product}` : ""}` : "لم يُزر من قبل",
      rep_id: rep_id ?? d.last_rep_id, rep: rep ?? d.last_rep };
  };
  const pack = (xs: Array<ActionDoctor | null>) => { const ok = xs.filter((x): x is ActionDoctor => !!x); return { total: ok.length, rows: ok.slice(0, limit) }; };
  const since = (d: string) => daysAr(Math.max(1, daysBetween(d, today)));
  // a sample with a done visit after it has been followed: keep those nobody went back to
  const followed = new Set(pend.filter(a => { const d = info.get(a.doctor_id); return d?.last_day && d.last_day > a.last; }).map(a => `${a.doctor_id}|${a.product_id}`));
  const oldestFirst = (a: { id: string }, b: { id: string }) => (info.get(a.id)?.last_day ?? "").localeCompare(info.get(b.id)?.last_day ?? "");
  return {
    a: pack(aLate.map(x => row(x.id, x.last_visit ? `لم يُزر منذ ${daysAr(x.days)}` : `أُضيف منذ ${daysAr(x.days)} ولم يُزر`, "زيارة هذا الأسبوع", x.rep_id, x.rep_name))),
    out: pack([...out.rows].sort(oldestFirst).map(x => row(x.id, `في غير أي خطة منذ ${daysAr(OUT_OF_PLAN_DAYS)}`, "إدراجه في خطة الأسبوع القادم", null, null))),
    quote: pack(quote.rows.sort((a, b) => a.day.localeCompare(b.day)).map(x => row(x.id, x.due ? `طلب عرض سعر وموعد متابعته فات ${dm(x.due)}` : `طلب عرض سعر منذ ${since(x.day)} بلا متابعة`, "إرسال العرض ثم تحديد موعد", x.rep_id, x.rep))),
    sample: pack(pend.filter(a => !followed.has(`${a.doctor_id}|${a.product_id}`)).sort((a, b) => a.last.localeCompare(b.last))
      .map(a => row(a.doctor_id, `استلم عينة منذ ${since(a.last)} ولا زيارة بعدها`, "سؤاله عن نتيجة التجربة", a.rep_id, repNames.get(a.rep_id ?? "") ?? null, samples.f.products.get(a.product_id)?.name ?? null))),
    stuck: pack(stuck.map(x => row(x.doctor_id, `${x.visits} عروض والمرحلة ثابتة على «مهتم» منذ ${dm(x.since)}`, "مراجعة السبب مع المندوب", x.rep_id, x.rep, x.product))),
    stopped: pack(stopped.map(x => { const r = row(x.doctor_id!, `${x.name}: لا طلب منذ ${daysAr(x.days_since ?? 0)}${x.usual_gap ? `، والمعتاد كل ${daysAr(x.usual_gap)}` : ""}`, "زيارة لمعرفة السبب", x.rep_id, x.rep_name); return r && { ...r, where: [x.clinic_name ?? x.name, r.where.split("، ").slice(1).join("، ")].filter(Boolean).join("، ") }; })),
    ready: pack(ready.map(o => row(o.doctor_id, `مهتم بـ ${o.product} منذ ${since(o.since)}`, "عينة أو عرض سعر", null, o.rep, o.product))),
  };
}
