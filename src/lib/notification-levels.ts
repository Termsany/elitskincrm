/** Two levels only: "important" needs the reader to act; "info" is FYI. Badge counts important ones. Pure (shared client/server). */
export const INFO_KINDS = [
  "plan_approved", "expense_approved", "expense_reimbursed", "doctor_request_approved", "visit_weekly_report", "document_signed", "sign_request_done",
  "calendar_confirmed", "service_request_cancelled", "comment", "task_completed", "order_approved",
];
export const levelOf = (kind: string): "important" | "info" => (INFO_KINDS.includes(kind) ? "info" : "important");

/** Group title when several notifications of one kind pile up. */
export const GROUP_LABEL: Record<string, string> = {
  plan_pending: "خطط بانتظار موافقتك", expense_pending: "مصروفات بانتظار اعتمادك", service_request_created: "طلبات جديدة من المناديب",
  sign_request: "طلبات توقيع", collaboration_request: "طلبات تعاون", daily_plan: "تذكيرات خطة اليوم", plan_remind: "تذكير بخطة الأسبوع", plan_approved: "خطط معتمدة",
  service_request_cancelled: "طلبات ملغاة", doctor_request_approved: "طلبات أطباء مقبولة", visit_weekly_report: "تقارير أسبوعية",
  service_request_updated: "تحديثات على طلباتك", reminder: "تذكيرات", assigned: "مهام جديدة", morning_summary: "ملخص الصباح", finance_brief: "ملخص المستشار المالي", plan_behind: "تنبيهات خطة الشهر", plan_review: "مراجعات الخطة", smart_daily: "اقتراحات اليوم", plan_draft: "مسودات خطط", week_wrap: "ملخص الأسبوع", report_week: "تقرير الأسبوع", report_month: "تقرير الشهر", report_alert: "تنبيهات عاجلة", report_drop: "تنبيهات عاجلة", sales_pace: "متابعة البيع",
  daftra_sync_failed: "تنبيهات مزامنة دفترة", monthly_report: "التقارير الشهرية",
};

/** Notifications the reader can approve straight from the bell (admin). */
export const QUICK_APPROVE = ["plan_pending", "expense_pending"];

/** Short title of one notification shown on the phone (Web Push); the message itself is the body. */
const PUSH_TITLE: Record<string, string> = {
  plan_pending: "خطة بانتظار موافقتك", plan_approved: "اعتماد خطة", plan_revision: "طلب تعديل على الخطة", plan_comment: "ملاحظة على الخطة",
  plan_draft: "مسودة خطة", plan_remind: "تذكير بخطة الأسبوع", plan_behind: "متابعة خطة الشهر", plan_review: "مراجعة الخطة", daily_plan: "خطة اليوم",
  expense_pending: "مصروف بانتظار اعتمادك", expense_approved: "اعتماد مصروف", expense_reimbursed: "صرف مستحق", expense: "تحديث على مصروف",
  order_pending: "طلبية بانتظار الاعتماد", order_approved: "اعتماد طلبية",
  service_request: "تحديث على طلب", service_request_created: "طلب جديد", service_request_updated: "تحديث على طلبك", service_request_cancelled: "إلغاء طلب",
  service_request_comment: "تعليق على طلب", doctor_request_approved: "قبول طلب طبيب",
  sign_request: "طلب توقيع", sign_request_done: "اكتمال التوقيع", document_signed: "توقيع مستند",
  collaboration_request: "طلب تعاون", collaboration_update: "تحديث على طلب تعاون", calendar_confirmed: "تأكيد موعد",
  assigned: "مهمة جديدة", reminder: "تذكير بمهمة", overdue: "مهمة متأخرة", update: "تحديث على مهمة", comment: "تعليق جديد", task_completed: "إنجاز مهمة",
  visit_review: "مراجعة زيارة", visit_weekly_report: "التقرير الأسبوعي للزيارات", library_file: "ملف جديد في المكتبة",
  morning_summary: "ملخص الصباح", smart_daily: "اقتراحات اليوم", week_wrap: "ملخص الأسبوع", sales_pace: "متابعة البيع",
  report_week: "تقرير الأسبوع", report_month: "تقرير الشهر", report_alert: "تنبيه عاجل", report_drop: "تنبيه عاجل",
  daftra_sync_failed: "تعذّرت مزامنة دفترة", monthly_report: "التقرير الشهري",
};
export function pushTitle(kind: string): string {
  if (PUSH_TITLE[kind]) return PUSH_TITLE[kind];
  if (kind.startsWith("plan_change")) return "طلب تعديل على الخطة";
  return GROUP_LABEL[kind] ?? "إشعار جديد";
}
