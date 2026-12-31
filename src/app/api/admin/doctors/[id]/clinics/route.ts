import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { badId, UUID_RE, validIds } from "@/lib/ids";
import { doctorClinicsSql } from "@/lib/visit-clinic";

type Ctx = { params: Promise<{ id: string }> };
/** Other clinics one doctor may have besides his main one. */
const MAX = 6;
const no = (error: string, status = 400) => NextResponse.json({ error }, { status });
const listOf = async (id: string) => (await query<{ c: unknown }>(`SELECT ${doctorClinicsSql()} c FROM doctors d WHERE d.id=$1`, [id])).rows[0]?.c ?? [];

/** The clinics that can be added to this doctor. */
export async function GET(_req: Request, { params }: Ctx) {
  if (!validIds(await params)) return badId();
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const r = await query(`SELECT c.id, c.name, COALESCE(c.city,'') city FROM clinics c WHERE c.active AND c.merged_into IS NULL AND btrim(c.name)<>''
    AND NOT EXISTS (SELECT 1 FROM doctor_clinic_links k WHERE k.doctor_id=$1 AND k.clinic_id=c.id) ORDER BY c.name`, [id]);
  return NextResponse.json({ options: r.rows });
}

/** Adds a clinic: an existing one by id, or a new one by name and city. The main clinic is changed from the doctor's card, not here. */
export async function POST(req: Request, { params }: Ctx) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const body = await req.json().catch(() => null) as { clinicId?: unknown; name?: unknown; city?: unknown } | null;
  const clinicId = typeof body?.clinicId === "string" ? body.clinicId : "";
  const name = typeof body?.name === "string" ? body.name.trim() : "", city = typeof body?.city === "string" ? body.city.trim() : "";
  if (clinicId ? !UUID_RE.test(clinicId) : name.length < 2 || name.length > 120 || city.length > 80) return no("اختر العيادة أو اكتب اسمها");
  const error = await transaction(async c => {
    const d = (await c.query("SELECT clinic_id::text clinic_id FROM doctors WHERE id=$1 AND merged_into IS NULL FOR UPDATE", [id])).rows[0] as { clinic_id: string | null } | undefined;
    if (!d) return ["الطبيب غير موجود", 404] as const;
    if (!d.clinic_id) return ["حدّد العيادة الأساسية للطبيب أولًا من «تعديل البيانات»", 400] as const;
    // a typed name is matched to the clinic with the same name and city, exactly as the doctor's card does
    const k = (clinicId
      ? await c.query("SELECT id::text id, name FROM clinics WHERE id=$1 AND active AND merged_into IS NULL", [clinicId])
      : await c.query(`INSERT INTO clinics(name, city, source_key) VALUES($1, $2, forecast_clinic_key($1, $2)) ON CONFLICT (source_key) DO UPDATE SET source_key=EXCLUDED.source_key
          RETURNING COALESCE(merged_into, id)::text id, name`, [name, city])).rows[0] as { id: string; name: string } | undefined;
    if (!k) return ["العيادة غير موجودة", 404] as const;
    if (k.id === d.clinic_id) return ["هذه هي العيادة الأساسية للطبيب", 409] as const;
    const n = (await c.query("SELECT count(*)::int n FROM doctor_clinics WHERE doctor_id=$1 AND removed_at IS NULL AND clinic_id<>$2", [id, k.id])).rows[0].n as number;
    if (n >= MAX) return [`الحد الأقصى ${MAX} عيادات إضافية`, 400] as const;
    await c.query(`INSERT INTO doctor_clinics(doctor_id, clinic_id, created_by) VALUES($1,$2,$3) ON CONFLICT (doctor_id, clinic_id) DO UPDATE SET removed_at=NULL`, [id, k.id, user.id]);
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'add_clinic','doctor',$2,$3)", [user.id, id, JSON.stringify({ clinic_id: k.id, clinic: k.name })]);
    return null;
  });
  return error ? no(error[0], error[1]) : NextResponse.json({ clinics: await listOf(id) });
}

/** Takes a clinic off the doctor. Visits recorded there stay with that clinic. */
export async function DELETE(req: Request, { params }: Ctx) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const clinicId = new URL(req.url).searchParams.get("clinicId") || "";
  if (!UUID_RE.test(clinicId)) return no("اختر العيادة");
  const done = await transaction(async c => {
    const r = await c.query("UPDATE doctor_clinics SET removed_at=now() WHERE doctor_id=$1 AND clinic_id=$2 AND removed_at IS NULL", [id, clinicId]);
    if (r.rowCount) await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'remove_clinic','doctor',$2,$3)", [user.id, id, JSON.stringify({ clinic_id: clinicId })]);
    return !!r.rowCount;
  });
  return done ? NextResponse.json({ clinics: await listOf(id) }) : no("العيادة غير موجودة", 404);
}
