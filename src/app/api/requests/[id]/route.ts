import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { pool, query } from "@/lib/db";
import { canTransitionRequest, requestStatusLabel, type RequestStatus } from "@/lib/request-workflow";
import { badId, validIds } from "@/lib/ids";
import { HR_KINDS } from "@/lib/hr";
import { notify } from "@/lib/notifications/notify";

const priorities = new Set(["low", "normal", "high", "urgent"]);
const categories = new Set(["general", "hr", "products", "documents", "support", "doctor", "visit", "plan", "samples"]);

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {if(!validIds(await params))return badId();
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const result = await query(
    "SELECT requester_id,file_data,file_name,file_mime,signed_file_data,signed_file_name,signed_file_mime FROM service_requests WHERE id=$1",
    [id],
  );
  if (!result.rows[0]) return NextResponse.json({ error: "الطلب غير موجود" }, { status: 404 });
  const row = result.rows[0];
  if (user.role !== "admin" && row.requester_id !== user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const kind = new URL(req.url).searchParams.get("kind") === "signed" ? "signed" : "original";
  const data = kind === "signed" ? row.signed_file_data : row.file_data;
  const name = kind === "signed" ? row.signed_file_name : row.file_name;
  const mime = kind === "signed" ? row.signed_file_mime : row.file_mime;
  if (!data) return NextResponse.json({ error: "الملف غير موجود" }, { status: 404 });
  return new NextResponse(data, {
    headers: {
      "content-type": mime || "application/octet-stream",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name || "document")}`,
      "x-content-type-options": "nosniff",
    },
  });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {if(!validIds(await params))return badId();
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Invalid form" }, { status: 400 });

  const nextStatus = String(form.get("status") || "");
  const response = String(form.get("response") || "").trim().slice(0, 5000);
  const resolution = String(form.get("resolution_summary") || "").trim().slice(0, 5000);
  const internalNote = String(form.get("admin_note") || "").trim().slice(0, 5000);
  const priority = String(form.get("priority") || "");
  const category = String(form.get("category") || "");
  const dueRaw = String(form.get("due_at") || "");
  const dueAt = dueRaw ? new Date(dueRaw) : null;
  const assignedTo = String(form.get("assigned_to") || "") || null;

  if (priority && !priorities.has(priority)) return NextResponse.json({ error: "أولوية غير صالحة" }, { status: 400 });
  if (category && !categories.has(category)) return NextResponse.json({ error: "تصنيف غير صالح" }, { status: 400 });
  if (dueAt && !Number.isFinite(dueAt.getTime())) return NextResponse.json({ error: "موعد الإنجاز غير صالح" }, { status: 400 });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      // employee requests (leave, advances, letters) are decided only through /api/hr-requests
      "SELECT requester_id,title,status,kind FROM service_requests WHERE id=$1 AND kind <> ALL($2::text[]) FOR UPDATE",
      [id, HR_KINDS],
    );
    const current = locked.rows[0];
    if (!current) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "الطلب غير موجود" }, { status: 404 });
    }
    const target = (nextStatus || current.status) as RequestStatus;
    if (target !== current.status && !canTransitionRequest("admin", current.status, target)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "لا يمكن نقل الطلب إلى هذه الحالة" }, { status: 409 });
    }
    if (["needs_info", "rejected"].includes(target) && response.length < 3) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "اكتب رسالة واضحة للمندوب" }, { status: 400 });
    }
    if (["completed", "closed"].includes(target) && (resolution || response).length < 3) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "اكتب ملخص التنفيذ قبل الإغلاق" }, { status: 400 });
    }
    if (assignedTo) {
      const assignee = await client.query("SELECT 1 FROM users WHERE id=$1 AND role='admin' AND active=true", [assignedTo]);
      if (!assignee.rowCount) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "المسؤول المحدد غير صالح" }, { status: 400 });
      }
    }

    await client.query(
      `UPDATE service_requests SET
        status=$1,response=CASE WHEN $2<>'' THEN $2 ELSE response END,
        priority=CASE WHEN $3<>'' THEN $3 ELSE priority END,
        category=CASE WHEN $4<>'' THEN $4 ELSE category END,
        due_at=COALESCE($5,due_at),assigned_to=$6,
        resolution_summary=CASE WHEN $7<>'' THEN $7 ELSE resolution_summary END,
        claimed_at=CASE WHEN claimed_at IS NULL AND $1 IN ('in_progress','approved') THEN now() ELSE claimed_at END,
        closed_at=CASE WHEN status='closed' THEN closed_at ELSE NULL END,
        last_action_at=now(),updated_at=now(),responded_at=now(),responded_by=$8
       WHERE id=$9`,
      [target, response, priority, category, dueAt, assignedTo, resolution, user.id, id],
    );

    const sharedMessage = response || resolution || (target !== current.status ? `تم تحديث حالة الطلب إلى «${requestStatusLabel[target] || target}»` : "تم تحديث الطلب");
    await client.query(
      `INSERT INTO service_request_events(request_id,actor_id,event_type,visibility,message,from_status,to_status)
       VALUES($1,$2,$3,'shared',$4,$5,$6)`,
      [id, user.id, target !== current.status ? "status_changed" : "updated", sharedMessage, current.status, target],
    );
    if (internalNote) {
      await client.query(
        `INSERT INTO service_request_events(request_id,actor_id,event_type,visibility,message)
         VALUES($1,$2,'internal_note','admin',$3)`,
        [id, user.id, internalNote],
      );
    }
    await notify({ kind: "service_request_updated", to: current.requester_id, entity: { type: "service_request", id }, url: `/requests?request=${id}`, message: `تم تحديث طلبك: ${current.title}` }, client);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, status: target });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
