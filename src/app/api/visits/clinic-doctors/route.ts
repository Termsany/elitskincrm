import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requireUser } from "@/lib/guard";
import { canCreateVisit } from "@/lib/permissions";
import { accountMismatch } from "@/lib/account-check";
import { addDays, UUID_RE } from "@/lib/fmt";
import { riyadhToday } from "@/lib/riyadh-day";
import { visitDay } from "@/lib/rep-metrics";
import { visitClinicSql } from "@/lib/visit-clinic";
import { clinicDoctors, clinicDoctorsStart } from "@/lib/clinic-doctors";
import { oncePerDay, SKIP_DAYS, SKIP_REASONS, type SkipReason } from "@/lib/clinic-doctors-core";

/** The first day a reason can still be given for. */
async function firstDay() { const start = await clinicDoctorsStart(), back = addDays(riyadhToday(), -SKIP_DAYS); return start > back ? start : back; }

/**
 * The rep's own list. ?visitId= : the other doctors of that visit's clinic that day, explained ones included.
 * Without it: every doctor of the last days still owed a reason.
 */
export async function GET(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (!canCreateVisit(user.role)) return NextResponse.json({ doctors: [] });
  const from = await firstDay(), id = new URL(req.url).searchParams.get("visitId");
  if (id === null) return NextResponse.json({ doctors: oncePerDay(await clinicDoctors(from, riyadhToday(), user.id)).filter(d => d.state === "open") });
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  const v = (await query<{ day: string; clinic_id: string | null }>(`SELECT ${visitDay()}::text AS day, ${visitClinicSql()}::text clinic_id FROM visits v JOIN doctors d ON d.id=v.doctor_id WHERE v.id=$1 AND v.sales_rep_id=$2`, [id, user.id])).rows[0];
  if (!v) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  if (!v.clinic_id || v.day < from) return NextResponse.json({ doctors: [] });
  return NextResponse.json({ doctors: (await clinicDoctors(v.day, v.day, user.id)).filter(d => d.clinic_id === v.clinic_id && d.state !== "visited") });
}

const body = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  doctorIds: z.array(z.string().uuid()).min(1).max(200),
  reason: z.enum(Object.keys(SKIP_REASONS) as [SkipReason, ...SkipReason[]]),
  note: z.string().trim().max(300).default(""),
}).refine(x => x.reason !== "other" || x.note.length >= 3, { message: "اكتب السبب" });

/** One reason for one or more doctors of a clinic he visited that day; sending again replaces it. */
export async function POST(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (!canCreateVisit(user.role)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const moved = accountMismatch(req, user.id);
  if (moved) return moved;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: p.error.issues.find(i => i.code === "custom")?.message ?? "بيانات غير صحيحة" }, { status: 400 });
  const { day, reason, note } = p.data, ids = [...new Set(p.data.doctorIds)];
  if (day > riyadhToday() || day < await firstDay()) return NextResponse.json({ error: `يمكن تسجيل السبب خلال ${SKIP_DAYS} أيام من الزيارة فقط` }, { status: 400 });
  const owed = new Set((await clinicDoctors(day, day, user.id)).filter(d => d.state === "open" || d.state === "explained").map(d => d.doctor_id));
  if (!ids.every(x => owed.has(x))) return NextResponse.json({ error: "تغيّرت القائمة؛ حدّث الصفحة ثم أعد المحاولة" }, { status: 409 });
  await query(`INSERT INTO clinic_doctor_skips(rep_id, doctor_id, day, reason, note) SELECT $1, x, $3::date, $4, $5 FROM unnest($2::uuid[]) x
    ON CONFLICT (rep_id, doctor_id, day) DO UPDATE SET reason=EXCLUDED.reason, note=EXCLUDED.note, created_at=now()`, [user.id, ids, day, reason, note]);
  return NextResponse.json({ ok: true, saved: ids.length });
}
