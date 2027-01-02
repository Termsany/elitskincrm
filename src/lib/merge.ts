import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { clinicPairs, doctorPairs, withoutDismissed, type Dismissal, type MClinic, type MDoctor, type Pair } from "@/lib/merge-match";
import { isDone, lastVisitSql } from "@/lib/rep-metrics";
import { visitClinicSql } from "@/lib/visit-clinic";

/**
 * Merge duplicate clinics / doctors. Everything that points at the dropped record moves to the one kept, inside one
 * transaction; the dropped record is kept inactive with merged_into, and every merge is written to merge_log.
 */
export class MergeError extends Error {}

const DOCTOR_TABLES = ["visits", "tasks", "plan_items", "doctor_requests", "calendar_events", "doctor_followups", "detailing_sessions", "expenses", "visit_checkins"] as const;

async function clientsOf(c: PoolClient, clinicId: string) {
  const r = await c.query<{ k: string }>(`SELECT b.client_id k FROM daftra_client_branches b WHERE b.clinic_id=$1
    UNION SELECT l.client_id FROM daftra_client_links l WHERE l.clinic_id=$1 UNION SELECT cc.daftra_client_id FROM clinics cc WHERE cc.id=$1 AND cc.daftra_client_id IS NOT NULL`, [clinicId]);
  return r.rows.map(x => Number(x.k));
}

/** A follow-up task stays open only until the doctor's next done visit by the same rep (the visit that set it doesn't count). */
const visitedSince = (f: string, doctors: string) => `EXISTS (SELECT 1 FROM visits v WHERE v.doctor_id = ANY(${doctors}) AND v.sales_rep_id=${f}.sales_rep_id AND ${isDone("v")}
  AND v.visited_at > ${f}.created_at AND v.id IS DISTINCT FROM ${f}.visit_id)`;

async function mergeDoctorsTx(c: PoolClient, keep: string, drop: string, by: string, name?: string) {
  if (keep === drop) throw new MergeError("اختر طبيبين مختلفين");
  const r = await c.query<{ id: string; name: string; status: string; merged_into: string | null }>("SELECT id, name, status, merged_into FROM doctors WHERE id = ANY($1::uuid[]) FOR UPDATE", [[keep, drop]]);
  const k = r.rows.find(x => x.id === keep), d = r.rows.find(x => x.id === drop);
  if (!k || !d) throw new MergeError("الطبيب غير موجود");
  if (k.merged_into || d.merged_into) throw new MergeError("أحدهما مدموج مسبقًا");
  const moved: Record<string, number> = {};
  // The other record's clinic becomes one of the kept doctor's clinics, and his visits stay in the clinic they were in.
  const main = (await c.query<{ id: string; clinic_id: string | null }>("SELECT id, clinic_id FROM doctors WHERE id = ANY($1::uuid[])", [[keep, drop]])).rows;
  const keepClinic = main.find(x => x.id === keep)!.clinic_id, dropClinic = main.find(x => x.id === drop)!.clinic_id;
  if (keepClinic) {
    if (dropClinic && dropClinic !== keepClinic) await c.query("UPDATE visits SET clinic_id=$1 WHERE doctor_id=$2 AND clinic_id IS NULL", [dropClinic, drop]);
    await c.query("UPDATE visits SET clinic_id=NULL WHERE doctor_id=$1 AND clinic_id=$2", [drop, keepClinic]);
    await c.query(`INSERT INTO doctor_clinics(doctor_id, clinic_id, created_by) SELECT $1, k.clinic_id, $3 FROM doctor_clinic_links k WHERE k.doctor_id=$2 AND k.clinic_id<>$4
      ON CONFLICT (doctor_id, clinic_id) DO UPDATE SET removed_at=NULL`, [keep, drop, by, keepClinic]);
  }
  for (const t of DOCTOR_TABLES) moved[t] = (await c.query(`UPDATE ${t} SET doctor_id=$1 WHERE doctor_id=$2`, [keep, drop])).rowCount || 0;
  await c.query(`DELETE FROM doctor_month_pauses p WHERE p.doctor_id=$2 AND EXISTS (SELECT 1 FROM doctor_month_pauses q WHERE q.doctor_id=$1 AND q.rep_id=p.rep_id AND q.month=p.month)`, [keep, drop]);
  moved.doctor_month_pauses = (await c.query("UPDATE doctor_month_pauses SET doctor_id=$1 WHERE doctor_id=$2", [keep, drop])).rowCount || 0;
  await c.query(`DELETE FROM clinic_doctor_skips p WHERE p.doctor_id=$2 AND EXISTS (SELECT 1 FROM clinic_doctor_skips q WHERE q.doctor_id=$1 AND q.rep_id=p.rep_id AND q.day=p.day)`, [keep, drop]);
  moved.clinic_doctor_skips = (await c.query("UPDATE clinic_doctor_skips SET doctor_id=$1 WHERE doctor_id=$2", [keep, drop])).rowCount || 0;
  // on the focus list once, under the record that is kept
  await c.query("DELETE FROM focus_doctors WHERE doctor_id=$2 AND EXISTS (SELECT 1 FROM focus_doctors WHERE doctor_id=$1)", [keep, drop]);
  moved.focus_doctors = (await c.query("UPDATE focus_doctors SET doctor_id=$1 WHERE doctor_id=$2", [keep, drop])).rowCount || 0;
  // fill what the kept record is missing (phone only when it can't clash with the unique name+clinic+phone)
  await c.query(`UPDATE doctors k SET email = CASE WHEN btrim(k.email)='' THEN d.email ELSE k.email END,
      specialty = CASE WHEN btrim(k.specialty)='' THEN d.specialty ELSE k.specialty END,
      classification = CASE WHEN btrim(k.classification)='' THEN d.classification ELSE k.classification END
    FROM doctors d WHERE k.id=$1 AND d.id=$2`, [keep, drop]);
  await c.query(`UPDATE doctors k SET phone=d.phone FROM doctors d WHERE k.id=$1 AND d.id=$2 AND btrim(k.phone)='' AND btrim(d.phone)<>''
    AND NOT EXISTS (SELECT 1 FROM doctors x WHERE x.id<>k.id AND x.name=k.name AND x.clinic_name=k.clinic_name AND x.phone=d.phone)`, [keep, drop]);
  // the follow-ups that the other record's visits already answered
  moved.followups_closed = (await c.query(`UPDATE doctor_followups f SET status='completed', completed_at=now() WHERE f.doctor_id=$1 AND f.status='open' AND ${visitedSince("f", "ARRAY[$1]::uuid[]")}`, [keep])).rowCount || 0;
  // the owner may keep the other record's spelling of the name; the closed record steps aside if the two would clash
  const renamed = name !== undefined && name !== k.name;
  if (renamed) {
    if (name !== d.name) throw new MergeError("اختر أحد الاسمين");
    await c.query(`UPDATE doctors d SET name = d.name || ' (مدموج)' FROM doctors k WHERE d.id=$2 AND k.id=$1 AND k.clinic_name=d.clinic_name AND k.phone=d.phone`, [keep, drop]);
    await c.query("UPDATE doctors SET name=$2 WHERE id=$1", [keep, name]);
  }
  await c.query("UPDATE doctors SET status='inactive', merged_into=$1 WHERE id=$2", [keep, drop]);
  await c.query("UPDATE doctors SET merged_into=$1 WHERE merged_into=$2", [keep, drop]);
  await c.query("INSERT INTO merge_log(kind, keep_id, drop_id, details, merged_by) VALUES('doctor',$1,$2,$3,$4)", [keep, drop, JSON.stringify({ name: d.name, kept: k.name, ...(renamed ? { renamed_to: name } : {}), moved }), by]);
  return moved;
}

export const mergeDoctors = (keep: string, drop: string, by: string, name?: string) => transaction(c => mergeDoctorsTx(c, keep, drop, by, name));

export function mergeClinics(keep: string, drop: string, by: string) {
  return transaction(async c => {
    if (keep === drop) throw new MergeError("اختر عيادتين مختلفتين");
    const r = await c.query<{ id: string; name: string; city: string; active: boolean; merged_into: string | null; daftra_client_id: string | null; source_key: string | null }>(
      "SELECT id, name, city, active, merged_into, daftra_client_id, source_key FROM clinics WHERE id = ANY($1::uuid[]) FOR UPDATE", [[keep, drop]]);
    const k = r.rows.find(x => x.id === keep), d = r.rows.find(x => x.id === drop);
    if (!k || !d) throw new MergeError("العيادة غير موجودة");
    if (k.merged_into || d.merged_into) throw new MergeError("إحداهما مدموجة مسبقًا");
    const kc = await clientsOf(c, keep), dc = await clientsOf(c, drop);
    if (kc.length && dc.length && !kc.some(x => dc.includes(x))) throw new MergeError("العيادتان مربوطتان بعملاء مختلفين في دفترة — غالبًا هما فرعان مختلفان وليستا مكررتين");
    if (k.daftra_client_id && d.daftra_client_id && k.daftra_client_id !== d.daftra_client_id) throw new MergeError("لكل من العيادتين عميل مختلف في دفترة");
    // the same doctor in both clinics (same name + phone) becomes one doctor first, so the move can't clash
    const twins = (await c.query<{ dd: string; kd: string }>(`SELECT dd.id dd, kd.id kd FROM doctors dd JOIN doctors kd ON kd.id<>dd.id AND kd.name=dd.name AND kd.phone=dd.phone AND kd.clinic_name=$1 AND kd.merged_into IS NULL
      WHERE dd.clinic_id=$2 AND dd.merged_into IS NULL`, [k.name, drop])).rows;
    for (const t of twins) await mergeDoctorsTx(c, t.kd, t.dd, by);
    const doctors = (await c.query("UPDATE doctors SET clinic_id=$1, clinic_name=$2, clinic_link_manual=true WHERE clinic_id=$3 AND merged_into IS NULL", [keep, k.name, drop])).rowCount || 0;
    await c.query("UPDATE doctors SET clinic_id=$1 WHERE clinic_id=$2", [keep, drop]); // merged leftovers
    // doctors who had the dropped clinic as another clinic, and the visits recorded there
    await c.query(`INSERT INTO doctor_clinics(doctor_id, clinic_id, created_at, created_by, removed_at) SELECT doctor_id, $1, created_at, created_by, removed_at FROM doctor_clinics WHERE clinic_id=$2
      ON CONFLICT (doctor_id, clinic_id) DO UPDATE SET removed_at=CASE WHEN doctor_clinics.removed_at IS NULL OR EXCLUDED.removed_at IS NULL THEN NULL ELSE EXCLUDED.removed_at END`, [keep, drop]);
    await c.query("DELETE FROM doctor_clinics WHERE clinic_id=$1", [drop]);
    await c.query("UPDATE visits v SET clinic_id=CASE WHEN d.clinic_id=$1 THEN NULL ELSE $1::uuid END FROM doctors d WHERE d.id=v.doctor_id AND v.clinic_id=$2", [keep, drop]);
    await c.query("UPDATE daftra_client_links SET clinic_id=$1 WHERE clinic_id=$2", [keep, drop]);
    if ((await c.query("SELECT 1 FROM daftra_client_branches WHERE clinic_id=$1", [keep])).rowCount) await c.query("DELETE FROM daftra_client_branches WHERE clinic_id=$1", [drop]);
    else await c.query("UPDATE daftra_client_branches SET clinic_id=$1 WHERE clinic_id=$2", [keep, drop]);
    if (d.daftra_client_id && !k.daftra_client_id) {
      await c.query("UPDATE clinics SET daftra_client_id=NULL WHERE id=$1", [drop]);
      await c.query("UPDATE clinics SET daftra_client_id=$1 WHERE id=$2", [d.daftra_client_id, keep]);
    }
    // The sync keys on source_key (e.g. 'daftra:<client>'): when the kept clinic has none it inherits the dropped one's,
    // so the next sync updates the kept clinic. Otherwise the key stays on the dropped clinic, where the sync no longer
    // touches it (merged clinics are skipped) — clearing it would make the sync create the clinic again.
    if (d.source_key && !k.source_key) {
      await c.query("UPDATE clinics SET source_key=NULL WHERE id=$1", [drop]);
      await c.query("UPDATE clinics SET source_key=$1 WHERE id=$2", [d.source_key, keep]);
    }
    // the reps' clinic split of their targets: both clinics' shares of a month and product add up (same basis);
    // otherwise the kept clinic's row wins, so a month's split never grows
    await c.query(`UPDATE sales_target_clinics q SET value = q.value + p.value FROM sales_target_clinics p
      WHERE q.clinic_id=$1 AND p.clinic_id=$2 AND q.month=p.month AND q.product_id=p.product_id AND q.basis=p.basis`, [keep, drop]);
    await c.query(`DELETE FROM sales_target_clinics p WHERE p.clinic_id=$2 AND EXISTS (SELECT 1 FROM sales_target_clinics q WHERE q.clinic_id=$1 AND q.month=p.month AND q.product_id=p.product_id)`, [keep, drop]);
    await c.query("UPDATE sales_target_clinics SET clinic_id=$1 WHERE clinic_id=$2", [keep, drop]);
    if (!k.city.trim() && d.city.trim()) await c.query("UPDATE clinics SET city=$1 WHERE id=$2", [d.city, keep]);
    await c.query("UPDATE clinics SET active=false, merged_into=$1 WHERE id=$2", [keep, drop]);
    await c.query("UPDATE clinics SET merged_into=$1 WHERE merged_into=$2", [keep, drop]);
    const details = { name: d.name, kept: k.name, doctors, doctors_merged: twins.length };
    await c.query("INSERT INTO merge_log(kind, keep_id, drop_id, details, merged_by) VALUES('clinic',$1,$2,$3,$4)", [keep, drop, JSON.stringify(details), by]);
    return details;
  });
}

type ClinicSide = MClinic & { linked: boolean };
type DoctorSide = MDoctor & { city: string; classification: string; last_visit: string | null; rep: string | null; linked: boolean };

/** SQL: the Daftra customer ids (as text) of clinic `c` — its branches, its links and its own customer. */
const clinicClientsSql = (c: string) => `ARRAY(SELECT b.client_id::text FROM daftra_client_branches b WHERE b.clinic_id=${c}.id
  UNION SELECT l.client_id::text FROM daftra_client_links l WHERE l.clinic_id=${c}.id UNION SELECT ${c}.daftra_client_id::text WHERE ${c}.daftra_client_id IS NOT NULL)`;
const ids = (xs: string[] | null) => (xs || []).map(Number);

/** Suggestions screen: likely duplicates not dismissed, best first, with what each side carries (so the owner keeps the richer one). */
export async function mergeSuggestions() {
  const [cl, dr, dis] = await Promise.all([
    query<{ id: string; name: string; city: string; clients: string[] | null; doctors: number; visits: number }>(`SELECT c.id, c.name, c.city, ${clinicClientsSql("c")} clients,
        (SELECT count(*) FROM doctor_clinic_links k JOIN doctors d ON d.id=k.doctor_id WHERE k.clinic_id=c.id AND d.merged_into IS NULL AND COALESCE(d.status,'active')='active')::int doctors,
        (SELECT count(*) FROM visits v JOIN doctors d ON d.id=v.doctor_id WHERE ${visitClinicSql()}=c.id AND ${isDone()})::int visits
      FROM clinics c WHERE c.active AND c.merged_into IS NULL`),
    query<Omit<DoctorSide, "clients" | "linked"> & { clients: string[] | null }>(`SELECT d.id, d.name, d.clinic_id, d.clinic_name, d.city, d.phone, d.classification,
        (SELECT count(*) FROM visits v WHERE v.doctor_id=d.id AND ${isDone()})::int visits, (${lastVisitSql("d.id")} AT TIME ZONE 'Asia/Riyadh')::date::text last_visit,
        (SELECT u.name FROM visits v JOIN users u ON u.id=v.sales_rep_id WHERE v.doctor_id=d.id AND ${isDone()} ORDER BY v.visited_at DESC LIMIT 1) rep,
        CASE WHEN c.id IS NULL THEN NULL ELSE ${clinicClientsSql("c")} END clients
      FROM doctors d LEFT JOIN clinics c ON c.id=d.clinic_id WHERE COALESCE(d.status,'active')='active' AND d.merged_into IS NULL`),
    query<Dismissal>("SELECT kind, a, b FROM merge_dismissals"),
  ]);
  const live: ClinicSide[] = cl.rows.map(x => ({ ...x, clients: ids(x.clients), linked: !!x.clients?.length })).filter(x => x.doctors > 0 || x.linked || x.visits > 0);
  const docs: DoctorSide[] = dr.rows.map(x => ({ ...x, clients: ids(x.clients), linked: !!x.clients?.length }));
  const sides = <S extends { id: string }>(xs: S[]) => (p: Pair) => ({ ...p, sides: [xs.find(x => x.id === p.a)!, xs.find(x => x.id === p.b)!] as [S, S] });
  return {
    clinics: withoutDismissed(clinicPairs(live), "clinic", dis.rows).map(sides(live)),
    doctors: withoutDismissed(doctorPairs(docs), "doctor", dis.rows).map(sides(docs)),
  };
}

const DOCTOR_MOVES: Record<(typeof DOCTOR_TABLES)[number] | "doctor_month_pauses", string> = {
  visits: "زيارة", plan_items: "زيارة مخططة", doctor_followups: "متابعة", tasks: "مهمة", calendar_events: "موعد", visit_checkins: "تسجيل حضور",
  detailing_sessions: "جلسة عرض منتج", doctor_requests: "طلب تعديل", expenses: "مصروف", doctor_month_pauses: "إيقاف شهري",
};

/** What a merge would move from `drop` to `keep`, read before the owner confirms (only the non-zero lines). */
export async function mergePreview(kind: "clinic" | "doctor", keep: string, drop: string): Promise<Array<{ label: string; n: number }>> {
  const table = kind === "clinic" ? "clinics" : "doctors";
  const ok = await query<{ n: number }>(`SELECT count(*)::int n FROM ${table} WHERE id = ANY($1::uuid[]) AND merged_into IS NULL`, [[keep, drop]]);
  if (keep === drop || ok.rows[0].n !== 2) throw new MergeError(kind === "clinic" ? "العيادة غير موجودة أو مدموجة مسبقًا" : "الطبيب غير موجود أو مدموج مسبقًا");
  let counts: Array<[string, number]>;
  if (kind === "doctor") {
    const keys = Object.keys(DOCTOR_MOVES);
    const r = await query<Record<string, number>>(`SELECT ${keys.map(t => `(SELECT count(*) FROM ${t} WHERE doctor_id=$1)::int ${t}`).join(", ")}`, [drop]);
    counts = keys.map(t => [DOCTOR_MOVES[t as keyof typeof DOCTOR_MOVES], r.rows[0][t]]);
    const closing = await query<{ n: number }>(`SELECT count(*)::int n FROM doctor_followups f WHERE f.doctor_id = ANY($1::uuid[]) AND f.status='open' AND ${visitedSince("f", "$1::uuid[]")}`, [[keep, drop]]);
    counts.push(["متابعة مفتوحة تُغلق لأن الطبيب زِير بعدها", closing.rows[0].n]);
  } else {
    const r = await query<{ doctors: number; visits: number; links: number; targets: number }>(`SELECT
        (SELECT count(*) FROM doctor_clinic_links k JOIN doctors d ON d.id=k.doctor_id WHERE k.clinic_id=$1 AND d.merged_into IS NULL)::int doctors,
        (SELECT count(*) FROM visits v JOIN doctors d ON d.id=v.doctor_id WHERE ${visitClinicSql()}=$1)::int visits,
        (SELECT cardinality(${clinicClientsSql("c")}) FROM clinics c WHERE c.id=$1)::int links,
        (SELECT count(*) FROM sales_target_clinics WHERE clinic_id=$1)::int targets`, [drop]);
    const x = r.rows[0];
    counts = [["طبيب", x.doctors], ["زيارة لأطبائها", x.visits], ["ربط بعميل دفترة", x.links], ["حصة من أهداف المناديب", x.targets]];
  }
  return counts.filter(([, n]) => n > 0).map(([label, n]) => ({ label, n }));
}
