import { query } from "@/lib/db";
import { UUID_RE } from "@/lib/fmt";

/** «سجل التغييرات»: reads audit_logs for the owner — who changed what and when. Nothing here writes or deletes. */
export const ENTITY_AR: Record<string, string> = {
  collection_followup: "متابعة تحصيل", security: "الدخول والأمان",
  user: "مستخدم", sales_rep: "مندوب", doctor: "طبيب", doctors: "الأطباء", visit: "زيارة", plan: "خطة", plan_item: "بند خطة", plan_edit_request: "طلب تعديل خطة",
  plan_frequencies: "تكرار الزيارات", product: "منتج", daftra_item: "صنف دفترة", rep_score: "أوزان التقييم", scorecard: "بطاقة الأداء", period: "إقفال شهر", market_size: "حجم السوق", forecast: "التوقع المعتمد", opportunity_probabilities: "احتمالات المراحل", expense: "مصروف", expense_category: "بند مصروفات",
  library_file: "ملف في المكتبة", sign_request: "طلب توقيع", task: "مهمة", calendar_event: "موعد", coaching_ride: "زيارة مزدوجة", ai_settings: "إعدادات المساعد",
};
export const ACTION_AR: Record<string, string> = {
  login_ok: "دخول ناجح", login_failed: "محاولة دخول خاطئة", login_locked: "إيقاف مؤقت للدخول", access_denied: "طلب مرفوض",
  review: "مراجعة", object: "اعتراض", recommend: "توصية", objection_accept: "قبول اعتراض", objection_reject: "رفض اعتراض",
  logout: "تسجيل خروج", password_reset: "كلمة مرور مؤقتة", password_reset_requested: "طلب كلمة مرور جديدة", password_change_failed: "محاولة تغيير كلمة المرور بكلمة حالية خاطئة",
  close_period: "إقفال شهر", reopen_period: "إعادة فتح شهر",
  create: "إضافة", update: "تعديل", delete: "حذف", remove: "إزالة", move: "نقل", approve: "اعتماد", reject: "رفض", withdrawn: "سحب", restore: "استرجاع", purge: "حذف نهائي",
  upload: "رفع", sign: "توقيع", request_sign: "طلب توقيع", import: "استيراد", import_undo: "تراجع عن استيراد", reset_data: "تصفير بيانات", password_change: "تغيير كلمة المرور",
  leave_balance_set: "ضبط رصيد الإجازات", set_rep_month_target: "هدف شهر", owner: "تغيير مندوب المنتج", share: "مشاركة", map: "ربط صنف", price_link: "ربط سعر", weights: "تغيير الأوزان", reopen: "إعادة فتح",
};
export type AuditRow = { id: string; at: string; actor: string | null; action: string; entity: string; entity_id: string; details: string };
export type AuditFilter = { entity?: string | null; actorId?: string | null; days?: number; page?: number };
export const AUDIT_PAGE = 50;

/** Pure: the filter as the query reads it. Unknown entities and bad ids are ignored; the window is 1–365 days. */
export function auditWindow(f: AuditFilter) {
  const days = Math.max(1, Math.min(365, Math.round(Number(f.days) || 30)));
  return { entity: f.entity && /^[a-z_]{1,40}$/.test(f.entity) ? f.entity : null, actorId: f.actorId && UUID_RE.test(f.actorId) ? f.actorId : null, days, page: Math.max(1, Math.round(Number(f.page) || 1)) };
}

export async function auditLog(filter: AuditFilter) {
  const f = auditWindow(filter);
  const where = `l.created_at > now() - make_interval(days => $1::int) AND ($2::text IS NULL OR l.entity = $2) AND ($3::uuid IS NULL OR l.actor_id = $3)`;
  const args = [f.days, f.entity, f.actorId];
  const [rows, total, entities, actors] = await Promise.all([
    query<AuditRow>(`SELECT l.id::text id, l.created_at at, u.name actor, l.action, l.entity, l.entity_id, left(l.details, 400) details
      FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_id WHERE ${where} ORDER BY l.created_at DESC, l.id DESC LIMIT ${AUDIT_PAGE} OFFSET $4`, [...args, (f.page - 1) * AUDIT_PAGE]),
    query<{ n: number }>(`SELECT count(*)::int n FROM audit_logs l WHERE ${where}`, args),
    query<{ entity: string }>("SELECT DISTINCT entity FROM audit_logs ORDER BY 1"),
    query<{ id: string; name: string }>("SELECT DISTINCT u.id::text id, u.name FROM audit_logs l JOIN users u ON u.id = l.actor_id ORDER BY u.name"),
  ]);
  return { ...f, rows: rows.rows, total: total.rows[0]?.n ?? 0, entities: entities.rows.map(e => e.entity), actors: actors.rows };
}
