import { NextResponse } from "next/server";
import { analyzeVisit } from "@/lib/visit-insights";
import { query } from "@/lib/db";
import { UUID_RE } from "@/lib/fmt";
import { requireUser } from "@/lib/guard";
import { accountMismatch } from "@/lib/account-check";
import { visitSchema, visitedAtError } from "@/lib/validation";
import { nextStepError } from "@/lib/visit-outcome";
import { canCreateVisit } from "@/lib/permissions";
import { validateVisitProducts } from "@/lib/visit-entry";
import { isDone } from "@/lib/rep-metrics";
import { followupClosedSql } from "@/lib/followups-sql";
import { notify } from "@/lib/notifications/notify";
import { CompetitorError, saveVisitCompetitors } from "@/lib/competitors";
import { linkCheckin } from "@/lib/visit-checkins";
import { alertCompetitorUse } from "@/lib/owner-alerts";
import { riyadhToday } from "@/lib/riyadh-day";
import { isDoneStatus } from "@/lib/visit-workflow";
import { measureAfterVisit } from "@/lib/task-measure";
import { inScope, SCOPE_ERROR } from "@/lib/product-scope";
import { autoLink } from "@/lib/plan-links";
import { sameDayVisitError } from "@/lib/visit-same-day";
import { doctorClinicsSql, NOT_HIS_CLINIC, resolveVisitClinic, visitCitySql, visitClinicNameSql } from "@/lib/visit-clinic";

export async function GET(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const limit = Math.min(Math.max(parseInt(searchParams.get("limit") || "30", 10) || 30, 1), 100);
  const offset = Math.max(parseInt(searchParams.get("offset") || "0", 10) || 0, 0);
  const doctorId = searchParams.get("doctorId");
  const status = searchParams.get("status");
  const repId = searchParams.get("repId");
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const q = (searchParams.get("q")||"").trim();
  const day = (v: string | null) => !v || (v.length <= 40 && Number.isFinite(Date.parse(v)));
  if ((doctorId && !UUID_RE.test(doctorId)) || (repId && !UUID_RE.test(repId)) || !day(from) || !day(to) || (status && !/^[a-z_]{1,30}$/.test(status)) || offset > 1e6)
    return NextResponse.json({ error: "قيمة غير صحيحة" }, { status: 400 });

  const conds: string[] = [];
  const vals: unknown[] = [];
  let idx = 1;
  // reps see only own visits
  if (user.role !== "admin") { conds.push(`v.sales_rep_id = $${idx}`); vals.push(user.id); idx++; }
  if (doctorId) { conds.push(`v.doctor_id = $${idx}`); vals.push(doctorId); idx++; }
  if (status) { conds.push(`v.status::text = $${idx}`); vals.push(status); idx++; }
  if (repId) { conds.push(`v.sales_rep_id = $${idx}`); vals.push(repId); idx++; }
  if (from) { conds.push(`v.visited_at >= $${idx}`); vals.push(new Date(from)); idx++; }
  if (to) { conds.push(`v.visited_at <= $${idx}`); vals.push(new Date(to)); idx++; }
  if (q) { conds.push(`(d.name ILIKE $${idx} OR ${visitClinicNameSql()} ILIKE $${idx} OR v.notes ILIKE $${idx})`); vals.push(`%${q}%`); idx++; }
  // quick flags for the rep's list
  const flag = searchParams.get("flag");
  if (flag === "followup") conds.push(`v.follow_up_at IS NOT NULL AND v.status::text<>'cancelled' AND NOT ${followupClosedSql()}`);
  if (flag === "order") conds.push(`EXISTS (SELECT 1 FROM visit_items x WHERE x.visit_id=v.id AND x.kind='order')`);
  if (flag === "sample") conds.push(`EXISTS (SELECT 1 FROM visit_items x WHERE x.visit_id=v.id AND x.kind='sample')`);
  if (flag === "noresult") conds.push(`${isDone()} AND v.follow_up_at IS NULL AND length(btrim(COALESCE(v.notes,''))) < 20 AND NOT EXISTS (SELECT 1 FROM visit_items x WHERE x.visit_id=v.id) AND NOT EXISTS (SELECT 1 FROM visit_presented_products x WHERE x.visit_id=v.id)`);
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const rows = await query(
    `SELECT v.id, v.visited_at, v.created_at, (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text AS day, v.notes, v.status, v.sales_rep_id, u.name rep_name, v.doctor_id, d.name doctor_name, ${visitClinicNameSql()} clinic_name, ${visitCitySql()} city, v.clinic_id, ${doctorClinicsSql()} doctor_clinics, NULLIF(upper(d.classification),'') cls,
            v.follow_up_at::text follow_up_at, COALESCE(v.follow_up_note,'') follow_up_note,
            (v.follow_up_at IS NOT NULL AND v.status::text<>'cancelled' AND NOT ${followupClosedSql()}) follow_up_open,
            COALESCE(json_agg(json_build_object('id', vi.id, 'product_id', vi.product_id, 'product_name', p.name, 'kind', vi.kind, 'quantity', vi.quantity, 'approval_status', vi.approval_status, 'approval_note', vi.approval_note, 'sample_purpose', vi.sample_purpose) ORDER BY vi.kind) FILTER (WHERE vi.id IS NOT NULL), '[]'::json) items,
            COALESCE((SELECT json_agg(json_build_object('product_id',pp.product_id,'product_name',pr.name,'reaction',pp.reaction) ORDER BY pr.name) FROM visit_presented_products pp JOIN products pr ON pr.id=pp.product_id WHERE pp.visit_id=v.id),'[]'::json) presented,
            COALESCE((SELECT json_agg(json_build_object('id',va.id,'file_name',va.file_name,'mime_type',va.mime_type,'size_bytes',va.size_bytes) ORDER BY va.created_at DESC) FROM visit_attachments va WHERE va.visit_id=v.id),'[]'::json) attachments
     FROM visits v
     JOIN users u ON u.id=v.sales_rep_id
     JOIN doctors d ON d.id=v.doctor_id
     LEFT JOIN visit_items vi ON vi.visit_id=v.id
     LEFT JOIN products p ON p.id=vi.product_id
     ${where}
     GROUP BY v.id, u.name, d.id, d.name, d.clinic_name, d.city, d.classification
     ORDER BY v.visited_at DESC
     LIMIT $${idx} OFFSET $${idx+1}`,
    [...vals, limit, offset]
  );
  return NextResponse.json({ visits: rows.rows });
}

export async function POST(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (!canCreateVisit(user.role)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const moved = accountMismatch(req, user.id);
  if (moved) return moved;
  const body = await req.json().catch(()=>null);
  const parsed = visitSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const { doctorId, notes, status, sampleItems, orderItems, visitedAt, presentedProducts, idempotencyKey, competitors, closeFollowups } = parsed.data;
  // a result that promises something needs the next step and its date (only a visit that took place)
  if (status === "completed") { const owed = nextStepError(parsed.data.outcome, parsed.data.follow_up_at, parsed.data.follow_up_note); if (owed) return NextResponse.json({ error: owed }, { status: 400 }); }
  if (visitedAt) { const err = visitedAtError(visitedAt); if (err) return NextResponse.json({ error: err }, { status: 400 }); }

  if (presentedProducts !== undefined) {
    const rule = validateVisitProducts(presentedProducts.map((x) => x.productId), sampleItems.map((x) => x.productId));
    if (rule) return NextResponse.json({ error: rule }, { status: 400 });
    const ids = [...new Set([...presentedProducts.map((x) => x.productId), ...sampleItems.map((x) => x.productId)])];
    if (ids.length) {
      const active = await query("SELECT count(*)::int n FROM products WHERE id = ANY($1::uuid[]) AND active=true", [ids]);
      if ((active.rows[0]?.n ?? 0) !== ids.length) return NextResponse.json({ error: "منتج غير متاح أو غير نشط" }, { status: 400 });
    }
  }
  // a rep records only the products he owns or shares: presented, samples and orders alike
  if (!inScope(user, [...(presentedProducts ?? []), ...sampleItems, ...orderItems].map((x) => x.productId))) return NextResponse.json({ error: SCOPE_ERROR }, { status: 403 });
  const client = await (await import("@/lib/db")).pool.connect();
  try {
    await client.query("BEGIN");
    const { lat, lng, accuracy_m, follow_up_at, follow_up_note } = parsed.data as Record<string,unknown>;
    const key = idempotencyKey || null;
    // sent again after a lost answer: the first copy, before the same-day rule sees it as a second visit
    if (key) {
      const sent = await client.query("SELECT id FROM visits WHERE sales_rep_id=$1 AND idempotency_key=$2", [user.id, key]);
      if (sent.rows[0]) { await client.query("COMMIT"); return NextResponse.json({ id: sent.rows[0].id, duplicate: true }, { status: 200 }); }
    }
    const twice = await sameDayVisitError(client, { repId: user.id, doctorId, at: visitedAt ? new Date(visitedAt as unknown as string) : new Date(), status });
    if (twice) {
      // the same visit sent twice at once: the other request saved it while this one waited for the lock
      const sent = key ? await client.query("SELECT id FROM visits WHERE sales_rep_id=$1 AND idempotency_key=$2", [user.id, key]) : null;
      await client.query("ROLLBACK");
      return sent?.rows[0] ? NextResponse.json({ id: sent.rows[0].id, duplicate: true }, { status: 200 }) : NextResponse.json({ error: twice, code: "same_day" }, { status: 409 });
    }
    const clinicId = await resolveVisitClinic(client, doctorId, parsed.data.clinicId);
    if (clinicId === undefined) { await client.query("ROLLBACK"); return NextResponse.json({ error: NOT_HIS_CLINIC }, { status: 400 }); }
    const v = await client.query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status, lat, lng, accuracy_m, follow_up_at, follow_up_note, idempotency_key, outcome, clinic_id) VALUES($1,$2,COALESCE($3, now()),$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (sales_rep_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING id",
      [doctorId, user.id, visitedAt ? new Date(visitedAt as unknown as string) : null, notes, status,
       (lat as number) ?? null, (lng as number) ?? null, (accuracy_m as number) ?? null,
       follow_up_at ? String(follow_up_at) || null : null, String(follow_up_note||""), key, parsed.data.outcome ?? null, clinicId]);
    if (!v.rows[0] && key) {
      const existing = await client.query("SELECT id FROM visits WHERE sales_rep_id=$1 AND idempotency_key=$2", [user.id, key]);
      if (existing.rows[0]) { await client.query("COMMIT"); return NextResponse.json({ id: existing.rows[0].id, duplicate: true }, { status: 200 }); }
    }
    const visitId = v.rows[0]?.id as string;
    if (!visitId) throw new Error("تعذر إنشاء الزيارة");
    // a check-in at the clinic that day gives the visit its time and location
    await linkCheckin(client, user.id, doctorId, visitId, visitedAt ?? new Date());
    for (const it of presentedProducts ?? []) await client.query("INSERT INTO visit_presented_products(visit_id, product_id, reaction) VALUES($1,$2,$3)", [visitId, it.productId, it.reaction]);
    for (const it of sampleItems) await client.query("INSERT INTO visit_items(visit_id, product_id, kind, quantity, sample_purpose) VALUES($1,$2,'sample',$3,$4)", [visitId, it.productId, it.quantity, it.purpose]);
    // orders now come from Daftra; kept for visits queued offline by older app builds
    for (const it of orderItems) {
      const order = await client.query("INSERT INTO visit_items(visit_id, product_id, kind, quantity, approval_status) VALUES($1,$2,'order',$3,'pending') RETURNING id", [visitId, it.productId, it.quantity]);
      await notify({ kind: "order_pending", to: { group: "staff" }, orderItemId: order.rows[0].id, message: `${user.name} أرسل طلبية جديدة تحتاج إلى اعتماد` }, client);
    }
    // the plan item this visit answers, when there is exactly one planned for that doctor on that day (lib/plan-links)
    if (isDoneStatus(status)) await autoLink(client, visitId);
    await saveVisitCompetitors(client, visitId, competitors ?? []);
    if (competitors?.some(c => c.usage === "current")) await alertCompetitorUse(client, visitId, riyadhToday());
    // a done visit closes the doctor's follow-up tasks the rep ticked (only theirs, for this doctor, still open)
    const closed = closeFollowups?.length && isDoneStatus(status)
      ? (await client.query(`UPDATE doctor_followups SET status='completed', completed_at=now() WHERE id = ANY($1::uuid[]) AND sales_rep_id=$2 AND doctor_id=$3
          AND completed_at IS NULL AND COALESCE(status,'open') NOT IN ('done','completed','closed','cancelled') RETURNING id`, [closeFollowups, user.id, doctorId])).rows.map(r => String(r.id))
      : [];
    await client.query("COMMIT");
    void measureAfterVisit(user.id);
    analyzeVisit(visitId).catch(e => console.error("visit insights", e));
    return NextResponse.json({ id: visitId, closed_followups: closed }, { status: 201 });
  } catch (e) {
    await client.query("ROLLBACK");
    if (e instanceof CompetitorError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  } finally { client.release(); }
}