import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { badId, validIds } from "@/lib/ids";
import { sniffUpload } from "@/lib/upload-sniff";
import { HR_KINDS, OPEN } from "@/lib/hr";
import { notify } from "@/lib/notifications/notify";
import { riyadhToday } from "@/lib/riyadh-day";
import { canRevokeHrApproval } from "@/lib/request-workflow";

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const NEXT: Record<string, { to: string; from: string[]; label: string }> = {
  approve: { to: "approved", from: OPEN, label: "اعتمد" },
  reject: { to: "rejected", from: OPEN, label: "رفض" },
  needs_info: { to: "needs_info", from: ["pending", "reopened", "in_progress"], label: "طلب توضيحًا بشأن" },
  complete: { to: "completed", from: ["approved", "in_progress", ...OPEN], label: "سلّم" },
  revoke: { to: "cancelled", from: ["approved"], label: "ألغى اعتماد" },
};

/** Owner decision on an employee request: approve / reject / ask for info / complete (with the issued document as PDF) / revoke an approval. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const user = await getCurrentUser();
  if (!user) return bad("غير مسجل الدخول", 401);
  if (user.role !== "admin") return bad("غير مسموح", 403);
  const { id } = await params;
  const form = await req.formData().catch(() => null);
  if (!form) return bad("بيانات غير صالحة");
  const action = String(form.get("action") || ""), note = String(form.get("note") || "").trim().slice(0, 2000);
  const step = NEXT[action];
  if (!step) return bad("إجراء غير معروف");
  if ((action === "reject" || action === "needs_info" || action === "revoke") && note.length < 3) return bad("اكتب السبب للمندوب");
  const file = form.get("file");
  let doc: Buffer | null = null;
  if (file instanceof File && file.size > 0) {
    if (action !== "complete") return bad("يُرفع المستند عند التسليم فقط");
    if (file.size > 15 * 1024 * 1024) return bad("الحد الأقصى 15 ميجابايت");
    doc = Buffer.from(await file.arrayBuffer());
    if (sniffUpload(doc)?.mime !== "application/pdf") return bad("يجب أن يكون المستند PDF");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cur = (await client.query<{ requester_id: string; title: string; status: string; kind: string; start_date: string | null }>(
      "SELECT requester_id, title, status, kind, start_date::text start_date FROM service_requests WHERE id=$1 AND kind = ANY($2::text[]) FOR UPDATE", [id, HR_KINDS])).rows[0];
    if (!cur) { await client.query("ROLLBACK"); return bad("الطلب غير موجود", 404); }
    if (!step.from.includes(cur.status)) { await client.query("ROLLBACK"); return bad("تغيّرت حالة الطلب — حدّث الصفحة", 409); }
    if (action === "complete" && !["exit_reentry", "salary_letter"].includes(cur.kind)) { await client.query("ROLLBACK"); return bad("التسليم متاح للخطابات والتأشيرات فقط", 409); }
    if (action === "revoke" && !canRevokeHrApproval(cur, riyadhToday())) { await client.query("ROLLBACK"); return bad("لا يمكن إلغاء الاعتماد بعد بدء الإجازة أو أول قسط", 409); }
    const message = note || (action === "approve" ? "تم اعتماد الطلب" : action === "complete" ? "تم تجهيز المطلوب" : "");
    await client.query(
      `UPDATE service_requests SET status=$2, response=CASE WHEN $3<>'' THEN $3 ELSE response END,
         resolution_summary=CASE WHEN $2='completed' THEN $3 ELSE resolution_summary END,
         claimed_at=COALESCE(claimed_at, now()), responded_at=now(), responded_by=$4, last_action_at=now(), updated_at=now(),
         signed_file_data=COALESCE($5, signed_file_data), signed_file_name=COALESCE($6, signed_file_name), signed_file_mime=COALESCE($7, signed_file_mime)
       WHERE id=$1`,
      [id, step.to, message, user.id, doc, doc && file instanceof File ? file.name : null, doc ? "application/pdf" : null]);
    await client.query(
      "INSERT INTO service_request_events(request_id,actor_id,event_type,visibility,message,from_status,to_status) VALUES($1,$2,'status_changed','shared',$3,$4,$5)",
      [id, user.id, `${user.name} ${step.label} الطلب${message ? ` — ${message}` : ""}`, cur.status, step.to]);
    const verdict = { approved: "اعتُمد ✓", rejected: "رُفض", needs_info: "يحتاج إلى توضيح", completed: "جاهز ✓", cancelled: "أُلغي اعتماده" }[step.to] || "حُدّث";
    await notify({ kind: "service_request_updated", to: cur.requester_id, entity: { type: "service_request", id }, url: `/work?hr=${id}`, message: `طلبك ${verdict}: ${cur.title}` }, client);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, status: step.to });
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
}
