/**
 * The steps around approving «بطاقة الأداء» (SRS FR-17.4, FR-17.5):
 *  - the sales manager reviews a finished month's card and leaves his note; the owner then approves (lib/scorecard);
 *  - a rep asks for one element of his own card to be looked at again; the manager (or the owner) records a recommendation
 *    with its reason; the owner decides. Accepting reopens an approved card so it is computed again from the source.
 * Nobody edits a figure here: a wrong figure is corrected where it comes from (Daftra, the visit, the receipt).
 */
import { query, transaction } from "@/lib/db";
import { ELEMENTS, type Element } from "@/lib/scorecard-core";

export class ReviewError extends Error { constructor(message: string, public status = 400) { super(message); } }
type Actor = { id: string; role: string; manager?: boolean };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
const isOwner = (a: Actor) => a.role === "admin" && !a.manager, isManager = (a: Actor) => a.role === "admin" && !!a.manager;
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const shift = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
/** A rep may object to the current month and the two before it. */
export const OBJECTION_MONTHS = 3, DETAILS_MIN = 10, NOTE_MIN = 5;

export type Review = { rep_id: string; at: string; by: string | null; note: string };
export async function reviewsOf(month: string, repIds: string[]): Promise<Review[]> {
  if (!repIds.length) return [];
  return (await query<Review>(`SELECT r.rep_id::text rep_id, r.reviewed_at AS at, u.name AS by, r.note FROM rep_scorecard_reviews r LEFT JOIN users u ON u.id = r.reviewed_by
    WHERE r.month = $1::date AND r.rep_id = ANY($2::uuid[])`, [`${month}-01`, repIds]).catch(() => ({ rows: [] }))).rows;
}

/** The sales manager records that he reviewed a finished month's card that is not approved yet. A second review replaces his note. */
export async function reviewCard(actor: Actor, repId: unknown, month: unknown, note: unknown, today: string) {
  if (!isManager(actor)) throw new ReviewError("مراجعة البطاقة لمدير المبيعات", 403);
  const rep = String(repId ?? ""), m = String(month ?? "");
  if (!UUID.test(rep) || !MONTH.test(m)) throw new ReviewError("طلب غير صحيح");
  if (m >= today.slice(0, 7)) throw new ReviewError("لا تُراجع بطاقة شهر لم ينتهِ");
  return transaction(async c => {
    if (!(await c.query("SELECT 1 FROM users WHERE id=$1 AND role='sales_rep'", [rep])).rowCount) throw new ReviewError("المندوب غير موجود", 404);
    if ((await c.query("SELECT 1 FROM rep_scorecards WHERE rep_id=$1 AND month=$2::date", [rep, `${m}-01`])).rowCount) throw new ReviewError("البطاقة معتمدة بالفعل", 409);
    await c.query(`INSERT INTO rep_scorecard_reviews(rep_id, month, note, reviewed_by) VALUES($1,$2::date,$3,$4)
      ON CONFLICT (rep_id, month) DO UPDATE SET note=EXCLUDED.note, reviewed_by=EXCLUDED.reviewed_by, reviewed_at=now()`, [rep, `${m}-01`, text(note, 500), actor.id]);
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'review','scorecard',$2,$3)", [actor.id, rep, JSON.stringify({ month: m, note: text(note, 500) })]);
    return { ok: true };
  });
}

export type Objection = {
  id: string; rep_id: string; rep: string; month: string; element: Element; details: string; reference: string; status: "open" | "accepted" | "rejected"; created_at: string;
  recommendation: "accept" | "reject" | null; manager_note: string | null; manager_by: string | null; decision_note: string | null; decided_by: string | null; decided_at: string | null;
};
/** The objections of a month: a rep's own, or every rep's for the owner and the sales manager. */
export async function objections(month: string, repId?: string): Promise<Objection[]> {
  return (await query<Objection>(`SELECT o.id::text id, o.rep_id::text rep_id, r.name rep, to_char(o.month,'YYYY-MM') AS month, o.element, o.details, o.reference, o.status, o.created_at,
      o.recommendation, o.manager_note, m.name manager_by, o.decision_note, d.name decided_by, o.decided_at
    FROM rep_scorecard_objections o JOIN users r ON r.id = o.rep_id LEFT JOIN users m ON m.id = o.manager_by LEFT JOIN users d ON d.id = o.decided_by
    WHERE o.month = $1::date ${repId ? "AND o.rep_id = $2" : ""} ORDER BY (o.status = 'open') DESC, o.created_at DESC`, repId ? [`${month}-01`, repId] : [`${month}-01`]).catch(() => ({ rows: [] }))).rows;
}

/** A rep asks for one element of his own card to be reviewed, with what he bases it on and the number of the invoice, visit or receipt. */
export async function objectCard(actor: Actor, b: { month?: unknown; element?: unknown; details?: unknown; reference?: unknown }, today: string) {
  if (actor.role !== "sales_rep") throw new ReviewError("الاعتراض يقدّمه المندوب على بطاقته", 403);
  const m = String(b.month ?? ""), el = String(b.element ?? "") as Element, details = text(b.details, 1000), reference = text(b.reference, 120);
  if (!MONTH.test(m) || !(ELEMENTS as readonly string[]).includes(el)) throw new ReviewError("طلب غير صحيح");
  const cur = today.slice(0, 7);
  if (m > cur || m < shift(cur, -(OBJECTION_MONTHS - 1))) throw new ReviewError("الاعتراض متاح على الشهر الجاري والشهرين السابقين فقط");
  if (details.length < DETAILS_MIN) throw new ReviewError("اكتب سبب الاعتراض بوضوح (10 أحرف على الأقل)");
  if (reference.length < 2) throw new ReviewError("اكتب رقم الفاتورة أو الزيارة أو السند الذي تستند إليه");
  return transaction(async c => {
    if ((await c.query("SELECT 1 FROM rep_scorecard_objections WHERE rep_id=$1 AND month=$2::date AND element=$3 AND status='open'", [actor.id, `${m}-01`, el])).rowCount) throw new ReviewError("لديك اعتراض مفتوح على هذا البند في هذا الشهر", 409);
    const id = (await c.query<{ id: string }>("INSERT INTO rep_scorecard_objections(rep_id, month, element, details, reference) VALUES($1,$2::date,$3,$4,$5) RETURNING id::text id", [actor.id, `${m}-01`, el, details, reference])).rows[0].id;
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'object','scorecard',$2,$3)", [actor.id, actor.id, JSON.stringify({ month: m, element: el, reference, objection: id })]);
    return { id };
  });
}

/** The sales manager (or the owner) records what he recommends for an open objection, and why. */
export async function recommend(actor: Actor, id: unknown, recommendation: unknown, note: unknown) {
  if (actor.role !== "admin") throw new ReviewError("غير مسموح", 403);
  const oid = String(id ?? ""), rec = String(recommendation ?? ""), why = text(note, 500);
  if (!UUID.test(oid) || (rec !== "accept" && rec !== "reject")) throw new ReviewError("طلب غير صحيح");
  if (why.length < NOTE_MIN) throw new ReviewError("اكتب سبب التوصية (5 أحرف على الأقل)");
  const r = await query<{ rep_id: string }>("UPDATE rep_scorecard_objections SET recommendation=$2, manager_note=$3, manager_by=$4, manager_at=now() WHERE id=$1 AND status='open' RETURNING rep_id::text rep_id", [oid, rec, why, actor.id]);
  if (!r.rows[0]) throw new ReviewError("الاعتراض غير موجود أو حُسم", 404);
  await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'recommend','scorecard',$2,$3)", [actor.id, r.rows[0].rep_id, JSON.stringify({ objection: oid, recommendation: rec, note: why })]);
  return { ok: true };
}

/** The owner decides an objection. Accepting reopens the card if it was approved, so it is computed again from the source. */
export async function decide(actor: Actor, id: unknown, decision: unknown, note: unknown) {
  if (!isOwner(actor)) throw new ReviewError("القرار في الاعتراض للمالك", 403);
  const oid = String(id ?? ""), dec = String(decision ?? ""), why = text(note, 500);
  if (!UUID.test(oid) || (dec !== "accept" && dec !== "reject")) throw new ReviewError("طلب غير صحيح");
  if (why.length < NOTE_MIN) throw new ReviewError("اكتب سبب القرار (5 أحرف على الأقل)");
  return transaction(async c => {
    const o = (await c.query<{ rep_id: string; month: string }>("UPDATE rep_scorecard_objections SET status=$2, decision_note=$3, decided_by=$4, decided_at=now() WHERE id=$1 AND status='open' RETURNING rep_id::text rep_id, to_char(month,'YYYY-MM') AS month",
      [oid, dec === "accept" ? "accepted" : "rejected", why, actor.id])).rows[0];
    if (!o) throw new ReviewError("الاعتراض غير موجود أو حُسم", 404);
    let reopened = false;
    if (dec === "accept") {
      const was = await c.query<{ score: string }>("DELETE FROM rep_scorecards WHERE rep_id=$1 AND month=$2::date RETURNING score", [o.rep_id, `${o.month}-01`]);
      reopened = !!was.rowCount;
      if (reopened) await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'reopen','scorecard',$2,$3)", [actor.id, o.rep_id, JSON.stringify({ month: o.month, score: Number(was.rows[0].score), reason: `قبول اعتراض المندوب: ${why}` })]);
    }
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'scorecard',$3,$4)", [actor.id, dec === "accept" ? "objection_accept" : "objection_reject", o.rep_id, JSON.stringify({ objection: oid, month: o.month, note: why })]);
    return { ok: true, reopened };
  });
}
