import { NextResponse } from "next/server";
import { transaction } from "@/lib/db";
import { requireAdmin, requireOwner } from "@/lib/guard";
import { deleteDoctor, deletePreview, DoctorDeleteError } from "@/lib/doctor-delete";
import { riyadhToday } from "@/lib/riyadh-day";
import { badId, validIds } from "@/lib/ids";
import { doctorUpdateSchema } from "@/lib/validation";

/** Admin edit of a doctor's card: validated fields only, one audit row with the old and new values. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const parsed = doctorUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "بيانات غير صالحة" }, { status: 400 });
  const input = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)) as Record<string, string>;
  const keys = Object.keys(input);
  if (!keys.length) return NextResponse.json({ error: "لا تغييرات" }, { status: 400 });

  const out = await transaction(async c => {
    const cur = (await c.query(`SELECT ${keys.join(",")} FROM doctors WHERE id=$1 FOR UPDATE`, [id])).rows[0] as Record<string, unknown> | undefined;
    if (!cur) return null;
    const changed = keys.filter(k => String(cur[k] ?? "") !== input[k]);
    if (!changed.length) return { changed };
    const sets = changed.map((k, i) => `${k}=$${i + 1}`);
    // a new clinic name or city re-links the clinic automatically (the sync trigger skips manual links)
    if (changed.includes("clinic_name") || changed.includes("city")) sets.push("clinic_link_manual=false");
    await c.query(`UPDATE doctors SET ${sets.join(", ")} WHERE id=$${changed.length + 1}`, [...changed.map(k => input[k]), id]);
    const details = Object.fromEntries(changed.map(k => [k, { from: cur[k] ?? "", to: input[k] }]));
    await c.query(`INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'update','doctor',$2,$3)`, [user.id, id, JSON.stringify(details)]);
    return { changed };
  });
  if (!out) return NextResponse.json({ error: "الطبيب غير موجود" }, { status: 404 });
  return NextResponse.json({ ok: true, changed: out.changed });
}

/** «مسح الطبيب»: what it would do (GET), and doing it (DELETE). The owner only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await requireOwner();
  if (denied) return denied;
  if (!validIds(await params)) return badId();
  const preview = await deletePreview((await params).id, riyadhToday());
  return preview ? NextResponse.json(preview) : NextResponse.json({ error: "الطبيب غير موجود" }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  if (!validIds(await params)) return badId();
  try { return NextResponse.json({ ok: true, ...(await deleteDoctor((await params).id, user.id, riyadhToday())) }); }
  catch (e) {
    if (e instanceof DoctorDeleteError) return NextResponse.json({ error: e.message }, { status: 409 });
    console.error("doctor delete failed", e); return NextResponse.json({ error: "تعذر المسح، ولم يتغير شيء" }, { status: 500 });
  }
}
