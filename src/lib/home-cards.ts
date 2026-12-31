import { query } from "@/lib/db";
import { addDays, pct } from "@/lib/fmt";
import { overdueTaskSql } from "@/lib/admin-pending";
import { clientsOfClinicSql } from "@/lib/clinic-groups";
import { custodyOverview } from "@/lib/custody";
import { pausedByTeamSql } from "@/lib/doctor-pauses";
import { teamSamples, judgedSamples } from "@/lib/doctor-stages";
import { avgProgress, daysSince, NO_SALE_DAYS, visitsWithoutSale } from "@/lib/home-core";
import { A_UNVISITED_DAYS } from "@/lib/owner-alerts-core";
import { countedPlan, isDone, itemDone, lastVisitSql, visitDay } from "@/lib/rep-metrics";
import { activeReps } from "@/lib/reps";
import { SAMPLE_WINDOW_DAYS, type SampleStatus } from "@/lib/sample-core";
import { visitClinicNameSql, visitClinicSql } from "@/lib/visit-clinic";

/**
 * The figures and lists behind four of the home's cards («الأطباء»، «الالتزام بالخطة»، «العينات»، «المهام») and the visits
 * behind «اليوم». The sales card reads /api/sales. Every rule comes from its own module; nothing is redefined here.
 */
const MAX_ROWS = 200;

/* ───────── «الأطباء» ───────── */
export type CardDoctor = { id: string; name: string; cls: string | null; clinic: string; city: string; month: number; visits: number; last: string | null; reps: string | null; lateA: boolean; noSale: boolean };
export async function doctorsCard(today: string) {
  const from = addDays(today, 1 - NO_SALE_DAYS), month = `${today.slice(0, 7)}-01`;
  const [rows, unlinked] = await Promise.all([
    query<Omit<CardDoctor, "lateA" | "noSale"> & { linked: number; sale: boolean; paused: boolean }>(`
      WITH v AS (SELECT v.doctor_id, v.sales_rep_id, ${visitDay()} AS day, ${visitClinicSql()} clinic_id FROM visits v JOIN doctors d ON d.id=v.doctor_id
          WHERE ${isDone()} AND ${visitDay()} BETWEEN $2::date AND $1::date),
        sold AS MATERIALIZED (SELECT client_id FROM daftra_sales_v WHERE client_id IS NOT NULL AND invoice_date BETWEEN $2::date AND $1::date GROUP BY 1 HAVING sum(value) > 0),
        cl AS MATERIALIZED (SELECT c.clinic_id, EXISTS (SELECT 1 FROM ${clientsOfClinicSql("c.clinic_id")} k) linked,
            EXISTS (SELECT 1 FROM ${clientsOfClinicSql("c.clinic_id")} k JOIN sold s ON s.client_id=k.client_id) sale
          FROM (SELECT DISTINCT clinic_id FROM v WHERE clinic_id IS NOT NULL) c),
        a AS (SELECT v.doctor_id, count(*) FILTER (WHERE v.day >= $3::date)::int AS month, count(*)::int visits, count(*) FILTER (WHERE cl.linked)::int linked, COALESCE(bool_or(cl.sale), false) sale,
            string_agg(DISTINCT u.name, '، ') reps
          FROM v JOIN users u ON u.id=v.sales_rep_id LEFT JOIN cl ON cl.clinic_id=v.clinic_id GROUP BY 1)
      SELECT d.id::text id, d.name, NULLIF(upper(btrim(d.classification)),'') cls, COALESCE(d.clinic_name,'') clinic, COALESCE(d.city,'') city,
        COALESCE(a.month,0) AS month, COALESCE(a.visits,0) visits, COALESCE(a.linked,0) linked, COALESCE(a.sale,false) sale, a.reps,
        (${lastVisitSql("d.id")} AT TIME ZONE 'Asia/Riyadh')::date::text AS last, ${pausedByTeamSql("d.id", "$1::date")} paused
      FROM doctors d LEFT JOIN a ON a.doctor_id=d.id WHERE COALESCE(d.status,'active')='active' ORDER BY d.name`, [today, from, month]),
    query<{ id: string; name: string; city: string; visits: number }>(`SELECT c.id::text id, c.name, COALESCE(c.city,'') city, count(*)::int visits
      FROM visits v JOIN doctors d ON d.id=v.doctor_id JOIN clinics c ON c.id=${visitClinicSql()}
      WHERE ${isDone()} AND ${visitDay()} BETWEEN $2::date AND $1::date AND COALESCE(d.status,'active')='active' AND NOT EXISTS (SELECT 1 FROM ${clientsOfClinicSql("c.id")} k)
      GROUP BY c.id, c.name, c.city ORDER BY 4 DESC, 2`, [today, from]),
  ]);
  // a doctor every rep paused this month is nobody's to visit: he counts only when someone visited him anyway
  const all = rows.rows.filter(d => d.month > 0 || !d.paused).map(({ linked, sale, paused, ...d }): CardDoctor => ({ ...d,
    lateA: d.cls === "A" && !paused && (!d.last || daysSince(d.last, today) >= A_UNVISITED_DAYS), noSale: visitsWithoutSale({ linked, sale }) }));
  const order = (x: CardDoctor) => `${x.cls ?? "Z"}${x.last ?? "0"}`; // class A first, then the longest without a visit
  const seen = all.filter(d => d.month > 0).sort((a, b) => b.month - a.month || a.name.localeCompare(b.name, "ar")), missed = all.filter(d => !d.month).sort((a, b) => order(a).localeCompare(order(b)));
  const lateA = all.filter(d => d.lateA).sort((a, b) => order(a).localeCompare(order(b))), noSale = all.filter(d => d.noSale).sort((a, b) => b.visits - a.visits);
  return { summary: { total: all.length, visited: seen.length, missed: missed.length, lateA: lateA.length, noSale: noSale.length, unlinked: unlinked.rows.length }, detail: { seen, missed, lateA, noSale, unlinked: unlinked.rows } };
}

/* ───────── «الالتزام بالخطة» ───────── */
export type PlanRow = { id: string; rep_id: string; rep: string; doctor_id: string; doctor: string; clinic: string; day: string };
/** This month's plan items up to today. Missed: the day has passed and no visit answered it. Outside: a done visit with no item for that doctor in its week. */
export async function planCard(today: string) {
  const month = `${today.slice(0, 7)}-01`;
  const [items, outside] = await Promise.all([
    query<PlanRow & { done: boolean }>(`SELECT pi.id::text id, p.user_id::text rep_id, u.name rep, d.id::text doctor_id, d.name doctor, COALESCE(d.clinic_name,'') clinic, pi.planned_date::text AS day, ${itemDone()} done
      FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN users u ON u.id=p.user_id JOIN doctors d ON d.id=pi.doctor_id
      WHERE ${countedPlan()} AND pi.planned_date BETWEEN $1::date AND $2::date ORDER BY pi.planned_date DESC, d.name`, [month, today]),
    query<PlanRow>(`SELECT v.id::text id, v.sales_rep_id::text rep_id, u.name rep, d.id::text doctor_id, d.name doctor, COALESCE(${visitClinicNameSql()},'') clinic, ${visitDay()}::text AS day
      FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id
      WHERE ${isDone()} AND ${visitDay()} BETWEEN $1::date AND $2::date AND NOT EXISTS (SELECT 1 FROM plan_item_visits l WHERE l.visit_id=v.id)
        AND NOT EXISTS (SELECT 1 FROM plan_items pi JOIN plans p ON p.id=pi.plan_id WHERE p.user_id=v.sales_rep_id AND ${countedPlan()} AND pi.doctor_id=v.doctor_id
          AND NOT EXISTS (SELECT 1 FROM plan_item_visits x WHERE x.plan_item_id=pi.id)
          AND pi.planned_date BETWEEN ${visitDay()} - extract(dow FROM ${visitDay()})::int AND ${visitDay()} - extract(dow FROM ${visitDay()})::int + 6)
      ORDER BY v.visited_at DESC`, [month, today]),
  ]);
  const count = (xs: Array<PlanRow & { done: boolean }>, out: PlanRow[]) => { const done = xs.filter(x => x.done).length;
    return { planned: xs.length, done, pct: pct(done, xs.length), missed: xs.filter(x => !x.done && x.day < today).length, today: xs.filter(x => !x.done && x.day === today).length, outside: out.length }; };
  const names = new Map([...items.rows, ...outside.rows].map(x => [x.rep_id, x.rep])); for (const r of await activeReps()) names.set(r.id, r.name);
  const strip = ({ done, ...x }: PlanRow & { done: boolean }): PlanRow => { void done; return x; };
  return { summary: count(items.rows, outside.rows), detail: {
    reps: [...names].map(([id, name]) => ({ id, name, ...count(items.rows.filter(x => x.rep_id === id), outside.rows.filter(x => x.rep_id === id)) })).sort((a, b) => b.planned - a.planned || a.name.localeCompare(b.name, "ar")),
    missed: items.rows.filter(x => !x.done && x.day < today).slice(0, MAX_ROWS).map(strip), outside: outside.rows.slice(0, MAX_ROWS) } };
}

/* ───────── «العينات» ───────── */
export type SampleState = SampleStatus | "unlinked";
/**
 * Samples given in the last SAMPLE_WINDOW_DAYS days, the doctors who got them and what came of them. The custody figures
 * (received, given since the last settlement, still with the rep) are added for the owner only.
 */
export async function samplesCard(today: string, owner: boolean) {
  const from = addDays(today, 1 - SAMPLE_WINDOW_DAYS);
  const [given, judged, team, custody] = await Promise.all([
    query<{ doctor_id: string; doctor: string; clinic: string; clinic_id: string | null; product_id: string; product: string; rep_id: string; rep: string; units: number; last: string }>(`
      SELECT d.id::text doctor_id, d.name doctor, COALESCE(${visitClinicNameSql()},'') clinic, (${visitClinicSql()})::text clinic_id, pr.id::text product_id, pr.name product, u.id::text rep_id, u.name rep,
        sum(vi.quantity)::int units, max(${visitDay()})::text AS last
      FROM visit_items vi JOIN visits v ON v.id=vi.visit_id JOIN doctors d ON d.id=v.doctor_id JOIN products pr ON pr.id=vi.product_id JOIN users u ON u.id=v.sales_rep_id
      WHERE vi.kind='sample' AND vi.approval_status<>'rejected' AND ${isDone()} AND ${visitDay()} BETWEEN $1::date AND $2::date GROUP BY 1,2,3,4,5,6,7,8 ORDER BY 10 DESC, 9 DESC`, [from, today]),
    judgedSamples(addDays(from, -SAMPLE_WINDOW_DAYS), today, today), // an attempt may have started before the period and still hold these samples
    teamSamples(from, today, today),
    owner ? custodyOverview() : null,
  ]);
  const state = new Map<string, SampleStatus>(); // the latest attempt of that clinic and product
  for (const a of [...judged.list].sort((x, y) => x.first.localeCompare(y.first))) state.set(`${a.clinic_id}|${a.product_id}`, a.status);
  const reps = new Map<string, { id: string; name: string; units: number }>();
  for (const g of given.rows) { const r = reps.get(g.rep_id) ?? { id: g.rep_id, name: g.rep, units: 0 }; r.units += g.units; reps.set(g.rep_id, r); }
  const lines = (custody ?? []).filter(r => r.products.length).map(r => ({ id: r.id, name: r.name, products: r.products.map(p => ({ name: p.product_name, received: p.issued - p.returned + p.adjusted, used: p.used, left: p.balance })) }));
  const sum = (f: (p: { received: number; used: number; left: number }) => number) => lines.reduce((s, r) => s + r.products.reduce((t, p) => t + f(p), 0), 0);
  return {
    summary: { days: SAMPLE_WINDOW_DAYS, units: given.rows.reduce((s, g) => s + g.units, 0), doctors: new Set(given.rows.map(g => g.doctor_id)).size, rate: team.total.rate, converted: team.total.converted, pending: team.total.pending,
      ...(lines.length ? { custody: { received: sum(p => p.received), used: sum(p => p.used), left: sum(p => p.left) } } : {}) },
    detail: { ...(owner ? { custody: lines } : {}), reps: [...reps.values()].sort((a, b) => b.units - a.units), flagged: team.flagged.length,
      doctors: given.rows.slice(0, MAX_ROWS).map(({ clinic_id, product_id, rep_id, ...g }) => { void rep_id; return { ...g, state: (state.get(`${clinic_id}|${product_id}`) ?? "unlinked") as SampleState }; }) },
  };
}

/* ───────── «المهام» ───────── */
export type CardTask = { id: string; title: string; due: string | null; progress: number; late: boolean; reps: string | null };
export async function tasksCard(today: string) {
  const [open, done] = await Promise.all([
    query<CardTask>(`SELECT t.id::text id, t.title, t.due_date::text due, t.progress, COALESCE(${overdueTaskSql("$1::date")}, false) late,
        (SELECT string_agg(u.name, '، ' ORDER BY u.name) FROM task_assignees ta JOIN users u ON u.id=ta.user_id WHERE ta.task_id=t.id) reps
      FROM tasks t WHERE NOT t.archived AND t.status::text IN ('pending','in_progress') ORDER BY t.due_date NULLS LAST, t.created_at`, [today]),
    query<{ id: string; title: string; day: string; reps: string | null }>(`SELECT * FROM (SELECT t.id::text id, t.title, (COALESCE(t.completed_at, (SELECT max(ta.completed_at) FROM task_assignees ta WHERE ta.task_id=t.id), t.updated_at) AT TIME ZONE 'Asia/Riyadh')::date::text AS day,
        (SELECT string_agg(u.name, '، ' ORDER BY u.name) FROM task_assignees ta JOIN users u ON u.id=ta.user_id WHERE ta.task_id=t.id) reps
      FROM tasks t WHERE t.status::text='completed') x WHERE x.day >= $1 ORDER BY x.day DESC`, [`${today.slice(0, 7)}-01`]),
  ]);
  const late = open.rows.filter(t => t.late).length;
  return { summary: { open: open.rows.length, progress: avgProgress(open.rows), running: open.rows.length - late, late, done: done.rows.length }, detail: { open: open.rows.slice(0, MAX_ROWS), done: done.rows.slice(0, MAX_ROWS) } };
}

/* ───────── «اليوم»: the visits and what is left of the plan, per rep ───────── */
export type TodayVisit = { id: string; rep_id: string; hm: string; doctor: string; clinic: string; outcome: string | null; done: boolean; follow_up: string | null };
export async function todayCard(today: string) {
  const [visits, left] = await Promise.all([
    query<TodayVisit>(`SELECT v.id::text id, v.sales_rep_id::text rep_id, to_char(v.visited_at AT TIME ZONE 'Asia/Riyadh','HH24:MI') hm, d.name doctor, COALESCE(${visitClinicNameSql()},'') clinic, v.outcome, ${isDone()} done, v.follow_up_at::text follow_up
      FROM visits v JOIN doctors d ON d.id=v.doctor_id WHERE ${visitDay()}=$1::date ORDER BY v.visited_at`, [today]),
    query<{ id: string; rep_id: string; doctor: string; clinic: string }>(`SELECT pi.id::text id, p.user_id::text rep_id, d.name doctor, COALESCE(d.clinic_name,'') clinic
      FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN doctors d ON d.id=pi.doctor_id WHERE ${countedPlan()} AND pi.planned_date=$1::date AND NOT ${itemDone()} ORDER BY pi.sort_order`, [today]),
  ]);
  return { visits: visits.rows, left: left.rows };
}

export const CARD_DETAILS = ["today", "doctors", "plan", "samples", "tasks"] as const;
export type CardDetail = typeof CARD_DETAILS[number];
export type HomeCardsData = { doctors: Awaited<ReturnType<typeof doctorsCard>>["summary"] | null; plan: Awaited<ReturnType<typeof planCard>>["summary"] | null; samples: Awaited<ReturnType<typeof samplesCard>>["summary"] | null; tasks: Awaited<ReturnType<typeof tasksCard>>["summary"] | null };
export type TodayDetail = Awaited<ReturnType<typeof todayCard>>;
export type DoctorsDetail = Awaited<ReturnType<typeof doctorsCard>>["detail"];
export type PlanDetail = Awaited<ReturnType<typeof planCard>>["detail"];
export type SamplesDetail = Awaited<ReturnType<typeof samplesCard>>["detail"];
export type TasksDetail = Awaited<ReturnType<typeof tasksCard>>["detail"];

/** The figures of the four cards; one that fails is null and the others still show. */
export async function homeCards(today: string, owner: boolean): Promise<HomeCardsData> {
  const get = async <T,>(name: string, p: Promise<{ summary: T }>) => { try { return (await p).summary; } catch (e) { console.error(`home card ${name}`, e); return null; } };
  const [doctors, plan, samples, tasks] = await Promise.all([get("doctors", doctorsCard(today)), get("plan", planCard(today)), get("samples", samplesCard(today, owner)), get("tasks", tasksCard(today))]);
  return { doctors, plan, samples, tasks };
}
export async function cardDetail(card: CardDetail, today: string, owner: boolean) {
  return card === "today" ? todayCard(today) : (await (card === "doctors" ? doctorsCard(today) : card === "plan" ? planCard(today) : card === "samples" ? samplesCard(today, owner) : tasksCard(today))).detail;
}
