import { query, transaction } from "@/lib/db";
import { addDays } from "@/lib/fmt";
import { isDone, visitDay } from "@/lib/rep-metrics";
import { notify } from "@/lib/notifications/notify";
import { insertTask } from "@/lib/task-create";
import { visitClinicNameSql } from "@/lib/visit-clinic";
import {
  AVG_DAYS, MAX_ACTIONS, canEditRide, canSeeRide, competencyTrends, scoreAverage, seeRideSql, shareProblem, sortCoverage,
  type Action, type CoverageRow, type Scores, type Viewer,
} from "@/lib/coaching-core";

/** Field coaching rides: reads and writes (the rules are in lib/coaching-core). */

export class CoachingError extends Error { constructor(message: string, public status = 400) { super(message); } }

type RideRow = {
  id: string; rep_id: string; rep_name: string; coach_id: string; coach_name: string; ride_date: string; status: "draft" | "shared";
  strengths: string; development: string; overall: number | null; actions: Action[]; shared_at: string | null; acknowledged_at: string | null; updated_at: string;
};
const RIDE_COLS = `r.id::text id, r.rep_id::text rep_id, ru.name rep_name, r.coach_id::text coach_id, cu.name coach_name, r.ride_date::text ride_date, r.status,
  r.strengths, r.development, r.overall, r.actions, r.shared_at::text shared_at, r.acknowledged_at::text acknowledged_at, r.updated_at::text updated_at`;
const RIDE_FROM = `coaching_rides r JOIN users ru ON ru.id=r.rep_id JOIN users cu ON cu.id=r.coach_id`;
/** The agreed actions of rides as the rep's tasks: open while pending or in progress. */
const ACTIONS_SQL = `SELECT t.id::text id, t.coaching_ride_id::text ride_id, t.title, t.due_date::text due, COALESCE(ta.status, t.status)::text status, ta.completed_at::text completed_at
  FROM tasks t JOIN coaching_rides r ON r.id=t.coaching_ride_id LEFT JOIN task_assignees ta ON ta.task_id=t.id AND ta.user_id=r.rep_id
  WHERE t.coaching_ride_id = ANY($1::uuid[]) AND NOT t.archived ORDER BY t.due_date NULLS LAST, t.created_at`;
export type RideAction = { id: string; ride_id: string; title: string; due: string | null; status: string; completed_at: string | null };
export const isOpenAction = (a: { status: string }) => a.status === "pending" || a.status === "in_progress";

async function scoresOf(ids: string[]) {
  const out = new Map<string, Scores>();
  if (!ids.length) return out;
  const r = await query<{ ride_id: string; competency: string; score: number }>("SELECT ride_id::text ride_id, competency, score FROM coaching_ride_scores WHERE ride_id = ANY($1::uuid[])", [ids]);
  for (const s of r.rows) out.set(s.ride_id, { ...out.get(s.ride_id), [s.competency]: s.score });
  return out;
}

async function rideRow(id: string) {
  return (await query<RideRow>(`SELECT ${RIDE_COLS} FROM ${RIDE_FROM} WHERE r.id=$1`, [id])).rows[0] || null;
}

/** One ride with everything its page shows; null when it does not exist or the viewer may not see it. */
export async function rideDetail(id: string, v: Viewer) {
  const r = await rideRow(id);
  if (!r || !canSeeRide(v, r)) return null;
  const editable = canEditRide(v, r);
  const [scores, visits, actions] = await Promise.all([
    scoresOf([id]),
    // the coach picks among the rep's visits of that day; everyone else sees the ones he attended
    query<{ id: string; hm: string; status: string; doctor: string; clinic: string; cls: string | null; linked: boolean; rating: number | null }>(`
      SELECT v.id::text id, to_char(v.visited_at AT TIME ZONE 'Asia/Riyadh','HH24:MI') hm, v.status::text status, d.name doctor, COALESCE(${visitClinicNameSql()},'') clinic,
        NULLIF(upper(d.classification),'') cls, (cv.visit_id IS NOT NULL) linked, vr.rating
      FROM visits v JOIN doctors d ON d.id=v.doctor_id LEFT JOIN coaching_ride_visits cv ON cv.visit_id=v.id AND cv.ride_id=$1 LEFT JOIN visit_reviews vr ON vr.visit_id=v.id
      WHERE v.sales_rep_id=$2 AND ${visitDay()}=$3::date AND ($4::boolean OR cv.visit_id IS NOT NULL) ORDER BY v.visited_at`, [id, r.rep_id, r.ride_date, editable]),
    query<RideAction>(ACTIONS_SQL, [[id]]),
  ]);
  return { ...r, scores: scores.get(id) || {}, visits: visits.rows, tasks: actions.rows, editable, isRep: v.id === r.rep_id };
}
export type RideDetail = NonNullable<Awaited<ReturnType<typeof rideDetail>>>;

/** A rep's rides the viewer may see (newest first), the competency trend over his shared rides, and the agreed actions. */
export async function repCoaching(repId: string, v: Viewer) {
  const rides = (await query<RideRow & { visits: number }>(`SELECT ${RIDE_COLS}, (SELECT count(*)::int FROM coaching_ride_visits cv WHERE cv.ride_id=r.id) visits
    FROM ${RIDE_FROM} WHERE r.rep_id=$1 AND ${seeRideSql(v, 2)} ORDER BY r.ride_date DESC, r.created_at DESC LIMIT 60`, v.kind === "owner" ? [repId] : [repId, v.id])).rows; // the owner's rule takes no viewer parameter
  const ids = rides.map(r => r.id);
  const [scores, actions] = await Promise.all([scoresOf(ids), ids.length ? query<RideAction>(ACTIONS_SQL, [ids]).then(x => x.rows) : Promise.resolve([] as RideAction[])]);
  const shared = rides.filter(r => r.status === "shared");
  return {
    rides: rides.map(r => ({ id: r.id, date: r.ride_date, status: r.status, coach: r.coach_name, mine: r.coach_id === v.id, overall: r.overall, avg: scoreAverage(scores.get(r.id) || {}),
      visits: r.visits, acknowledged_at: r.acknowledged_at, open: actions.filter(a => a.ride_id === r.id && isOpenAction(a)).length, actions: actions.filter(a => a.ride_id === r.id).length || r.actions.length })),
    trends: competencyTrends(shared.map(r => ({ date: r.ride_date, scores: scores.get(r.id) || {} }))),
    actions: actions.map(a => ({ ...a, date: rides.find(r => r.id === a.ride_id)?.ride_date || "" })),
  };
}
export type RepCoaching = Awaited<ReturnType<typeof repCoaching>>;

/** Per active rep: the last shared ride, shared rides this month, the average competency score over AVG_DAYS and the open agreed actions. */
export async function coachingCoverage(today: string) {
  const r = await query<CoverageRow>(`
    SELECT u.id::text id, u.name,
      (SELECT max(r.ride_date)::text FROM coaching_rides r WHERE r.rep_id=u.id AND r.status='shared') AS last,
      (SELECT count(*)::int FROM coaching_rides r WHERE r.rep_id=u.id AND r.status='shared' AND r.ride_date >= date_trunc('month', $1::date)) AS month,
      (SELECT round(avg(s.score), 1)::float8 FROM coaching_ride_scores s JOIN coaching_rides r ON r.id=s.ride_id WHERE r.rep_id=u.id AND r.status='shared' AND r.ride_date > $2::date) AS avg,
      (SELECT count(*)::int FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id AND ta.user_id=u.id
        WHERE t.coaching_ride_id IS NOT NULL AND NOT t.archived AND ta.status::text IN ('pending','in_progress')) AS open
    FROM users u WHERE u.role='sales_rep' AND u.active ORDER BY u.name`, [today, addDays(today, -AVG_DAYS)]);
  return sortCoverage(r.rows, today);
}
export type Coverage = Awaited<ReturnType<typeof coachingCoverage>>;

/** The coach opens a ride on a rep's day (a second open of the same day returns the same ride). */
export async function createRide(v: Viewer, repId: string, day: string, today: string) {
  if (v.kind === "rep") throw new CoachingError("غير مسموح", 403);
  if (day > today || day < addDays(today, -90)) throw new CoachingError("اختر يومًا خلال آخر 90 يومًا");
  const rep = (await query("SELECT 1 FROM users WHERE id=$1 AND role='sales_rep' AND active", [repId])).rowCount;
  if (!rep) throw new CoachingError("المندوب غير موجود", 404);
  return transaction(async c => {
    const ins = await c.query<{ id: string }>(`INSERT INTO coaching_rides(rep_id, coach_id, ride_date) VALUES($1,$2,$3) ON CONFLICT (coach_id, rep_id, ride_date) DO NOTHING RETURNING id::text id`, [repId, v.id, day]);
    if (ins.rows[0]) {
      await c.query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'create','coaching_ride',$2,$3)`, [v.id, ins.rows[0].id, JSON.stringify({ rep: repId, day })]);
      return ins.rows[0].id;
    }
    return (await c.query<{ id: string }>("SELECT id::text id FROM coaching_rides WHERE coach_id=$1 AND rep_id=$2 AND ride_date=$3", [v.id, repId, day])).rows[0].id;
  });
}

type Save = { visitIds?: string[]; scores?: Partial<Record<string, number | null>>; strengths?: string; development?: string; overall?: number | null; actions?: Action[] };

async function editableRide(id: string, v: Viewer) {
  const r = await rideRow(id);
  if (!r || !canSeeRide(v, r)) throw new CoachingError("غير موجود", 404);
  if (!canEditRide(v, r)) throw new CoachingError("يعدّل التقرير من كتبه فقط", 403);
  return r;
}

/** The coach saves the report (draft or shared). On a shared ride the agreed actions are tasks already, so `actions` is ignored there. */
export async function saveRide(id: string, v: Viewer, b: Save) {
  const r = await editableRide(id, v);
  await transaction(async c => {
    if (b.visitIds) {
      const ok = b.visitIds.length ? (await c.query(`SELECT count(*)::int n FROM visits v WHERE v.id = ANY($1::uuid[]) AND v.sales_rep_id=$2 AND ${visitDay()}=$3::date`, [b.visitIds, r.rep_id, r.ride_date])).rows[0].n : 0;
      if (ok !== new Set(b.visitIds).size) throw new CoachingError("الزيارات المختارة ليست من يوم المرافقة");
      await c.query("DELETE FROM coaching_ride_visits WHERE ride_id=$1", [id]);
      if (b.visitIds.length) await c.query("INSERT INTO coaching_ride_visits(ride_id, visit_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING", [id, b.visitIds]);
    }
    if (b.scores) {
      const set = Object.entries(b.scores).filter((e): e is [string, number] => typeof e[1] === "number");
      await c.query("DELETE FROM coaching_ride_scores WHERE ride_id=$1", [id]);
      if (set.length) await c.query("INSERT INTO coaching_ride_scores(ride_id, competency, score) SELECT $1, k, s FROM unnest($2::text[], $3::int[]) x(k, s)", [id, set.map(e => e[0]), set.map(e => e[1])]);
    }
    await c.query(`UPDATE coaching_rides SET strengths=COALESCE($2, strengths), development=COALESCE($3, development),
        overall=CASE WHEN $4::boolean THEN $5::smallint ELSE overall END, actions=CASE WHEN status='draft' AND $6::jsonb IS NOT NULL THEN $6::jsonb ELSE actions END, updated_at=now() WHERE id=$1`,
      [id, b.strengths ?? null, b.development ?? null, b.overall !== undefined, b.overall ?? null, b.actions ? JSON.stringify(b.actions) : null]);
    await c.query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'update','coaching_ride',$2,$3)`, [v.id, id, JSON.stringify({ status: r.status })]);
  });
}

/** The coach shares a draft: each agreed action becomes the rep's task (linked back to the ride) and the rep gets one notification. */
export async function shareRide(id: string, v: Viewer) {
  const r = await editableRide(id, v);
  if (r.status === "shared") throw new CoachingError("التقرير مُرسَل بالفعل");
  const scores = (await scoresOf([id])).get(id) || {};
  const problem = shareProblem({ overall: r.overall, scores, actions: r.actions });
  if (problem) throw new CoachingError(problem);
  await transaction(async c => {
    const upd = await c.query("UPDATE coaching_rides SET status='shared', shared_at=now(), actions='[]'::jsonb, updated_at=now() WHERE id=$1 AND status='draft'", [id]);
    if (!upd.rowCount) throw new CoachingError("التقرير مُرسَل بالفعل");
    for (const a of r.actions) await insertTask(c, { title: a.title, description: actionNote(r), assignees: [r.rep_id], createdBy: v.id, due: a.due, coachingRideId: id });
    await c.query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'share','coaching_ride',$2,$3)`, [v.id, id, JSON.stringify({ rep: r.rep_id, actions: r.actions.length })]);
    await notify({ kind: "coaching_shared", to: r.rep_id, entity: { type: "coaching_ride", id }, url: `/coaching/${id}`,
      message: `${r.coach_name} شاركك تقرير المرافقة الميدانية ليوم ${r.ride_date} مع ${r.actions.length} ${r.actions.length > 2 ? "إجراءات" : "إجراء"} متفق عليها` }, c);
  });
}
const actionNote = (r: RideRow) => `إجراء متفق عليه في المرافقة الميدانية مع ${r.coach_name} يوم ${r.ride_date}`;

/** One more agreed action on a shared ride: a task assigned to the rep like any other. */
export async function addRideAction(id: string, v: Viewer, a: Action) {
  const r = await editableRide(id, v);
  if (r.status !== "shared") throw new CoachingError("أضف الإجراءات في المسودة قبل الإرسال");
  await transaction(async c => {
    const n = (await c.query("SELECT count(*)::int n FROM tasks WHERE coaching_ride_id=$1 AND NOT archived", [id])).rows[0].n;
    if (n >= MAX_ACTIONS) throw new CoachingError(`${MAX_ACTIONS} إجراءات كحد أقصى`);
    const taskId = await insertTask(c, { title: a.title, description: actionNote(r), assignees: [r.rep_id], createdBy: v.id, due: a.due, coachingRideId: id });
    await c.query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'create','task',$2,$3)`, [v.id, taskId, a.title]);
    await notify({ kind: "assigned", to: r.rep_id, taskId, message: `مهمة جديدة: ${a.title}` }, c);
  });
}

/** The rep confirms he read his shared ride (once). */
export async function acknowledgeRide(id: string, v: Viewer) {
  if (v.kind !== "rep") throw new CoachingError("الاطلاع للمندوب", 403);
  const r = await query("UPDATE coaching_rides SET acknowledged_at=COALESCE(acknowledged_at, now()) WHERE id=$1 AND rep_id=$2 AND status='shared'", [id, v.id]);
  if (!r.rowCount) throw new CoachingError("غير موجود", 404);
}

/** The coach deletes his own draft; a shared report stays. */
export async function deleteRide(id: string, v: Viewer) {
  const r = await editableRide(id, v);
  if (r.status !== "draft") throw new CoachingError("لا يُحذف تقرير مُرسَل");
  await query("DELETE FROM coaching_rides WHERE id=$1 AND status='draft'", [id]);
  await query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'delete','coaching_ride',$2,$3)`, [v.id, id, JSON.stringify({ rep: r.rep_id, day: r.ride_date })]);
}

/** Days of a rep's done visits the coach may pick for a new ride (the last 30 days). */
export async function rideDays(repId: string, today: string) {
  return (await query<{ day: string; visits: number }>(`SELECT ${visitDay()}::text AS day, count(*)::int visits FROM visits v
    WHERE v.sales_rep_id=$1 AND ${isDone()} AND ${visitDay()} > $2::date GROUP BY 1 ORDER BY 1 DESC`, [repId, addDays(today, -30)])).rows;
}

