import { sameDayVisitError } from "@/lib/visit-same-day";
import { UUID_RE } from "@/lib/fmt";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query, pool } from "@/lib/db";
import { isIsoDate } from "@/lib/validation";
import { ENTRY_STATUSES, entryStatus } from "@/lib/visit-workflow";
import { notify } from "@/lib/notifications/notify";
import { NOT_HIS_CLINIC, resolveVisitClinic } from "@/lib/visit-clinic";
import { measureAfterVisit } from "@/lib/task-measure";
import { inScope, SCOPE_ERROR } from "@/lib/product-scope";

type Item = { productId: string; quantity: number; purpose?: string };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

/** Validates an optional items array; returns null when malformed. */
function items(value: unknown): Item[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 50) return null;
  const out: Item[] = [];
  for (const it of value) {
    if (!it || typeof it !== "object") return null;
    const { productId, quantity, purpose } = it as Record<string, unknown>;
    if (typeof productId !== "string" || !UUID_RE.test(productId)) return null;
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 100000) return null;
    if (purpose !== undefined && purpose !== null && typeof purpose !== "string") return null;
    out.push({ productId, quantity, purpose: typeof purpose === "string" ? purpose.slice(0, 200) : undefined });
  }
  return out;
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return json({ error: "غير مسجل الدخول" }, 401);
  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ error: "معرّف غير صحيح" }, 400);
  // Only admin can edit, or owner can edit own visit within 24h of recording it (visited_at can be back-dated)
  const existing = await query("SELECT sales_rep_id, created_at FROM visits WHERE id=$1", [id]);
  if (!existing.rows[0]) return json({ error: "غير موجود" }, 404);
  const owner = existing.rows[0] as { sales_rep_id: string; created_at: string };
  const isAdmin = user.role === "admin";
  const isOwner = owner.sales_rep_id === user.id;
  const within24h = (Date.now() - new Date(owner.created_at).getTime()) < 24 * 60 * 60 * 1000;
  if (!isAdmin && !(isOwner && within24h)) return json({ error: "غير مسموح" }, 403);

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return json({ error: "بيانات غير صالحة" }, 400);

  // ── validate everything before touching the database ──
  const sets: string[] = []; const vals: unknown[] = []; let idx = 1;
  if (body.notes !== undefined) {
    const n = String(body.notes).trim();
    if (n.length < 10) return json({ error: "الملاحظات 10 أحرف على الأقل" }, 400);
    if (n.length > 2000) return json({ error: "الملاحظات 2000 حرف كحد أقصى" }, 400);
    sets.push(`notes=$${idx++}`); vals.push(n);
  }
  if (body.status !== undefined) {
    // the edit form sends the visit's current status back, so a legacy follow_up visit keeps it
    const st = entryStatus(String(body.status));
    if (![...ENTRY_STATUSES, "follow_up"].includes(st)) return json({ error: "حالة غير صحيحة" }, 400);
    sets.push(`status=$${idx++}`); vals.push(st);
  }
  if (body.follow_up_at !== undefined) {
    const f = body.follow_up_at === null ? "" : String(body.follow_up_at);
    if (f && !isIsoDate(f)) return json({ error: "تاريخ المتابعة غير صحيح" }, 400);
    // a new follow-up date reopens a follow-up the rep had closed
    sets.push(`follow_up_done_at=CASE WHEN follow_up_at IS DISTINCT FROM $${idx}::date THEN NULL ELSE follow_up_done_at END`, `follow_up_at=$${idx++}`); vals.push(f || null);
  }
  if (body.follow_up_note !== undefined) {
    const fn = body.follow_up_note === null ? "" : String(body.follow_up_note);
    if (fn.length > 1000) return json({ error: "ملاحظة المتابعة 1000 حرف كحد أقصى" }, 400);
    sets.push(`follow_up_note=$${idx++}`); vals.push(fn);
  }
  // Doctor and GPS location are part of the visit's evidence: only an admin may correct them.
  if (body.doctorId !== undefined || body.lat !== undefined || body.lng !== undefined) {
    if (!isAdmin) return json({ error: "تعديل الطبيب أو الموقع للمدير فقط" }, 403);
    if (body.doctorId !== undefined) { if (typeof body.doctorId !== "string" || !UUID_RE.test(body.doctorId)) return json({ error: "طبيب غير صحيح" }, 400); sets.push(`doctor_id=$${idx++}`); vals.push(body.doctorId); }
    for (const k of ["lat", "lng"] as const) if (body[k] !== undefined) {
      const v = body[k] === null ? null : Number(body[k]);
      if (v !== null && (!Number.isFinite(v) || Math.abs(v) > (k === "lat" ? 90 : 180))) return json({ error: "موقع غير صحيح" }, 400);
      sets.push(`${k}=$${idx++}`); vals.push(v);
    }
  }
  // which of the doctor's clinics it was in (null = the main one); checked against the doctor inside the transaction
  const clinic = body.clinicId;
  if (clinic !== undefined && clinic !== null && (typeof clinic !== "string" || !UUID_RE.test(clinic))) return json({ error: NOT_HIS_CLINIC }, 400);
  const samples = items(body.sampleItems), orders = items(body.orderItems);
  if (samples === null || orders === null) return json({ error: "عناصر غير صحيحة" }, 400);
  if (!sets.length && clinic === undefined && samples === undefined && orders === undefined) return json({ ok: true });
  // a rep keeps the products already on his visit and may add only the ones he owns or shares
  if (user.role === "sales_rep" && (samples?.length || orders?.length)) {
    const kept = (await query<{ id: string }>(`SELECT product_id::text id FROM visit_items WHERE visit_id=$1 UNION SELECT product_id::text FROM visit_presented_products WHERE visit_id=$1`, [id])).rows.map(r => r.id);
    if (!inScope(user, [...(samples ?? []), ...(orders ?? [])].map(x => x.productId), kept)) return json({ error: SCOPE_ERROR }, 403);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT id, sales_rep_id, doctor_id, visited_at, status::text status FROM visits WHERE id=$1 FOR UPDATE", [id]);
    if (!locked.rows[0]) { await client.query("ROLLBACK"); return json({ error: "غير موجود" }, 404); }
    // a cancelled visit turned into a real one, or moved to another doctor, must not become the day's second visit
    // (an edit that changes neither is always allowed, also on doubles recorded before the rule)
    const was = locked.rows[0] as { sales_rep_id: string; doctor_id: string; visited_at: Date; status: string };
    const next = { status: body.status === undefined ? was.status : entryStatus(String(body.status)), doctorId: typeof body.doctorId === "string" ? body.doctorId : was.doctor_id };
    if (next.status !== "cancelled" && (next.status !== was.status || next.doctorId !== was.doctor_id)) {
      const twice = await sameDayVisitError(client, { repId: was.sales_rep_id, doctorId: next.doctorId, at: new Date(was.visited_at), status: next.status, exceptId: id });
      if (twice) { await client.query("ROLLBACK"); return json({ error: twice, code: "same_day" }, 409); }
    }
    // a visit moved to another doctor no longer belongs to the first one's other clinic
    if (clinic !== undefined || next.doctorId !== was.doctor_id) {
      const at = await resolveVisitClinic(client, next.doctorId, clinic as string | null | undefined);
      if (at === undefined) { await client.query("ROLLBACK"); return json({ error: NOT_HIS_CLINIC }, 400); }
      sets.push(`clinic_id=$${idx++}`); vals.push(at);
    }
    // Orders already approved/rejected by an admin are final — never delete or reset them.
    if (orders !== undefined) {
      const current = await client.query("SELECT id, approval_status FROM visit_items WHERE visit_id=$1 AND kind='order' FOR UPDATE", [id]);
      if ((current.rows as Array<{ approval_status: string }>).some(o => o.approval_status !== "pending")) {
        await client.query("ROLLBACK");
        return json({ error: "لا يمكن تعديل الطلبات بعد اعتمادها أو رفضها" }, 409);
      }
    }
    if (sets.length) {
      await client.query(`UPDATE visits SET ${sets.join(", ")} WHERE id=$${idx}`, [...vals, id]);
      await client.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'update','visit',$2,$3)", [user.id, id, JSON.stringify(body).slice(0, 2000)]);
    }
    if (samples !== undefined) {
      await client.query("DELETE FROM visit_items WHERE visit_id=$1 AND kind='sample'", [id]);
      for (const it of samples) await client.query("INSERT INTO visit_items(visit_id, product_id, kind, quantity, sample_purpose) VALUES($1,$2,'sample',$3,$4)", [id, it.productId, it.quantity, it.purpose || null]);
    }
    if (orders !== undefined) {
      await client.query("DELETE FROM visit_items WHERE visit_id=$1 AND kind='order' AND approval_status='pending'", [id]);
      for (const it of orders) {
        const status = isAdmin ? "approved" : "pending";
        const order = await client.query("INSERT INTO visit_items(visit_id, product_id, kind, quantity, approval_status, approved_by, approved_at) VALUES($1,$2,'order',$3,$4,$5,$6) RETURNING id", [id, it.productId, it.quantity, status, isAdmin ? user.id : null, isAdmin ? new Date() : null]);
        if (!isAdmin) await notify({ kind: "order_pending", to: { group: "staff" }, orderItemId: order.rows[0].id, message: `${user.name} عدّل طلبية وتحتاج إلى اعتماد` }, client);
      }
    }
    await client.query("COMMIT");
    void measureAfterVisit(was.sales_rep_id);
    return json({ ok: true });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("visit update failed", e);
    return json({ error: "تعذر حفظ التعديل" }, 500);
  } finally { client.release(); }
}

/** The owner deletes a visit; the sales manager is refused (manager-scope reports his real role here). */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin" || user.manager) return json({ error: "غير مسموح" }, 403);
  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ error: "معرّف غير صحيح" }, 400);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const visit = await client.query("SELECT id FROM visits WHERE id=$1 FOR UPDATE", [id]);
    if (!visit.rows[0]) { await client.query("ROLLBACK"); return json({ error: "غير موجود" }, 404); }
    // Deleting a visit cascades to its items: refuse when an order was already decided.
    const orders = await client.query("SELECT id, approval_status FROM visit_items WHERE visit_id=$1 AND kind='order' FOR UPDATE", [id]);
    if ((orders.rows as Array<{ approval_status: string }>).some(o => o.approval_status !== "pending")) {
      await client.query("ROLLBACK");
      return json({ error: "لا يمكن حذف هذه الزيارة لأن فيها طلبية اعتُمدت أو رُفضت؛ حذفها يمحو قرار الطلبية" }, 409);
    }
    const rep = (await client.query("SELECT sales_rep_id::text rep FROM visits WHERE id=$1", [id])).rows[0]?.rep as string | undefined;
    await client.query("DELETE FROM visits WHERE id=$1", [id]);
    await client.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id) VALUES($1,'delete','visit',$2)", [user.id, id]);
    await client.query("COMMIT");
    if (rep) void measureAfterVisit(rep);
    return json({ ok: true });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("visit delete failed", e);
    return json({ error: "تعذر حذف الزيارة" }, 500);
  } finally { client.release(); }
}
