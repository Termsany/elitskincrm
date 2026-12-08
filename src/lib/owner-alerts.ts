import { query } from "@/lib/db";
import { isDone, visitDay } from "@/lib/rep-metrics";
import { pausedByTeamSql } from "@/lib/doctor-pauses";
import { salesOpportunities } from "@/lib/doctor-stages";
import { notify, type NotifyDb } from "@/lib/notifications/notify";
import { aDoctorMessage, aUnvisited, digestUrl, dueAgain, opportunityMessage, REALERT_DAYS, type ADoctorRow, type Logged } from "@/lib/owner-alerts-core";

/**
 * The owner's alerts (rules in lib/owner-alerts-core), sent to the owner only (`admins`: the sales manager is not one).
 * - morning digests (worker, 08:05 Riyadh, Sun–Thu): class-A doctors not visited for 14 days, and sales opportunities
 * - at once, from the visit save: a doctor reported to use a competitor now, once per doctor and competitor
 * The customers who stopped ordering stay in lib/report-notify (report_alert), with the same alert_log.
 * alert_log keeps what was last sent per (kind, subject, reason); see migration 099.
 */
const pool: NotifyDb = { query: (sql, params) => query(sql, params ?? []) };
const OWNER = { group: "admins" } as const;

export type LogItem = { subject: string; reason: string; state: string };
/** The items due today (dueAgain against alert_log). */
export async function dueItems<T extends LogItem>(kind: string, items: T[], today: string, every = REALERT_DAYS, db: NotifyDb = pool): Promise<T[]> {
  if (!items.length) return [];
  const rows = (await db.query(`SELECT subject, reason, state, alerted_on::text AS day FROM alert_log WHERE kind=$1 AND subject = ANY($2::text[])`,
    [kind, [...new Set(items.map(i => i.subject))]])).rows as Array<LogItem & { day: string }>;
  const prev = new Map<string, Logged>(rows.map(r => [`${r.subject}|${r.reason}`, { state: r.state, on: r.day }]));
  return items.filter(i => dueAgain(prev.get(`${i.subject}|${i.reason}`), i.state, today, every));
}
/** Records the items as sent today with their state. */
export async function markAlerted(kind: string, items: LogItem[], today: string, db: NotifyDb = pool) {
  if (!items.length) return;
  await db.query(`INSERT INTO alert_log(kind, subject, reason, state, alerted_on) SELECT $1, x.s, x.r, x.st, $5::date FROM unnest($2::text[], $3::text[], $4::text[]) x(s, r, st)
    ON CONFLICT (kind, subject, reason) DO UPDATE SET state=EXCLUDED.state, alerted_on=EXCLUDED.alerted_on`,
    [kind, items.map(i => i.subject), items.map(i => i.reason), items.map(i => i.state), today]);
}

/** Active class-A doctors not paused by the whole team, with their last done visit (and its rep) or the day they were added. */
export async function aDoctorRows(today: string): Promise<ADoctorRow[]> {
  return (await query<ADoctorRow>(`
    WITH l AS (SELECT DISTINCT ON (v.doctor_id) v.doctor_id, ${visitDay()} AS day, v.sales_rep_id, u.name rep_name
      FROM visits v JOIN users u ON u.id=v.sales_rep_id WHERE ${isDone()} AND ${visitDay()} <= $1::date ORDER BY v.doctor_id, v.visited_at DESC)
    SELECT d.id::text id, d.name, l.day::text last_visit, (d.created_at AT TIME ZONE 'Asia/Riyadh')::date::text added,
      l.sales_rep_id::text rep_id, l.rep_name
    FROM doctors d LEFT JOIN l ON l.doctor_id=d.id
    WHERE COALESCE(d.status, 'active')='active' AND upper(btrim(d.classification))='A' AND NOT ${pausedByTeamSql("d.id", "$1::date")}`, [today])).rows;
}

type Sent = { items: number; written: number };
async function digest<T extends LogItem>(kind: "a_doctor_unvisited" | "sales_opportunity", all: T[], today: string, force: boolean,
  build: (due: T[]) => { message: string; url: string }): Promise<Sent> {
  const due = await dueItems(kind, all, today);
  if (!due.length) return { items: 0, written: 0 };
  const { message, url } = build(due);
  const { written } = await notify({ kind, to: OWNER, message, url, day: today, refresh: force });
  await markAlerted(kind, due, today);
  return { items: due.length, written };
}

/** The morning digests. `force` (the owner's manual run) refreshes today's notices. */
export async function runOwnerAlerts(today: string, force = false) {
  const [rows, opps] = await Promise.all([aDoctorRows(today), salesOpportunities(today)]);
  const a = aUnvisited(rows, today).map(x => ({ ...x, subject: x.id, reason: "", state: x.last_visit ?? "" }));
  const o = opps.map(x => ({ ...x, subject: x.doctor_id, reason: `${x.type}:${x.product_id}`, state: x.since }));
  const [aSent, oSent] = await Promise.all([
    digest("a_doctor_unvisited", a, today, force, due => ({ message: aDoctorMessage(due), url: digestUrl(due.map(x => x.id), "/doctors?q=A") })),
    digest("sales_opportunity", o, today, force, due => ({ message: opportunityMessage(due, today), url: digestUrl(due.map(x => x.doctor_id), "/doctors?tag=hot") })),
  ]);
  return { aDoctors: aSent, opportunities: oSent };
}

/**
 * On the visit's transaction, after its competitor entries are saved: tells the owner which competitors the doctor is now
 * reported to use for the first time (alert_log keeps one row per doctor and competitor, so each pair alerts once).
 */
export async function alertCompetitorUse(db: NotifyDb, visitId: string, today: string) {
  const fresh = (await db.query(`
    WITH x AS (SELECT DISTINCT v.doctor_id::text subject, COALESCE(vc.competitor_product_id::text, 'n:' || vc.norm_name) reason, COALESCE(p.name, vc.raw_name) name
      FROM visit_competitors vc JOIN visits v ON v.id=vc.visit_id LEFT JOIN competitor_products p ON p.id=vc.competitor_product_id
      WHERE vc.visit_id=$1 AND vc.usage='current'),
    ins AS (INSERT INTO alert_log(kind, subject, reason, alerted_on) SELECT 'competitor_current', subject, reason, $2::date FROM x ON CONFLICT DO NOTHING RETURNING subject, reason)
    SELECT x.name FROM x JOIN ins USING (subject, reason) ORDER BY x.name`, [visitId, today])).rows as Array<{ name: string }>;
  if (!fresh.length) return 0;
  const v = (await db.query(`SELECT d.id::text doctor_id, d.name doctor, NULLIF(btrim(d.clinic_name), '') clinic, u.name rep
    FROM visits v JOIN doctors d ON d.id=v.doctor_id JOIN users u ON u.id=v.sales_rep_id WHERE v.id=$1`, [visitId])).rows[0] as { doctor_id: string; doctor: string; clinic: string | null; rep: string };
  const message = `${v.doctor}${v.clinic ? ` (${v.clinic})` : ""} يستخدم حاليًا ${fresh.map(f => f.name).join("، ")} — زيارة ${v.rep}`;
  return (await notify({ kind: "competitor_current", to: OWNER, message, url: `/doctors/${v.doctor_id}`, entity: { type: "doctor", id: v.doctor_id } }, db)).written;
}
