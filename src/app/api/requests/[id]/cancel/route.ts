import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { pool } from "@/lib/db";
import { canCancelServiceRequest } from "@/lib/request-cancellation";
import { notify } from "@/lib/notifications/notify";

type ExistingRequest = { requester_id: string; status: string; title: string };

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "sales_rep") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query<ExistingRequest>("SELECT requester_id,status,title FROM service_requests WHERE id=$1 FOR UPDATE", [id]);
    const request = existing.rows[0];
    if (!request || request.requester_id !== user.id) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "الطلب غير موجود" }, { status: 404 });
    }
    if (!canCancelServiceRequest({ id: user.id, role: user.role }, request)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "لا يمكن إلغاء الطلب بعد صدور القرار أو إتمامه" }, { status: 409 });
    }
    const updated = await client.query(
      `UPDATE service_requests SET status='cancelled',cancelled_at=now(),cancelled_by=$1,last_action_at=now(),updated_at=now()
       WHERE id=$2 AND requester_id=$1 AND status IN ('pending','in_progress','needs_info') RETURNING id`,
      [user.id, id],
    );
    if (!updated.rows.length) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "تغيرت حالة الطلب؛ حدّث الصفحة وحاول مجددًا" }, { status: 409 });
    }
    await client.query(
      `INSERT INTO service_request_events(request_id,actor_id,event_type,visibility,message,from_status,to_status)
       VALUES($1,$2,'cancelled','shared',$3,$4,'cancelled')`,
      [id, user.id, `ألغى ${user.name} الطلب`, request.status],
    );
    await notify({ kind: "service_request_cancelled", to: { group: "admins" }, entity: { type: "service_request", id }, url: `/admin/requests?request=${id}`, message: `${user.name} ألغى الطلب: ${request.title}` }, client);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
