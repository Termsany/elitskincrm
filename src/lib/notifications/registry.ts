/**
 * The one list of notification kinds (pure: shared by the server, the bell and the push sender).
 * Every row in task_notifications has one of these kinds; a kind that is not listed here cannot be created.
 *
 * - group "action": something the reader has to deal with («تحتاج إجراءك»); "update": for information («التحديثات»)
 * - push "full": title and message on the phone; "title": title only (lock-screen privacy: money, HR, sales figures); "none": bell only
 * - priority "high" goes out as an urgent push; summaries and FYIs are "normal"
 * - live: the bell's live card that already stands for this event, so the row is shown under the card and counted once
 * - daily: at most one per person per day (the unique index of migration 077 lists exactly these kinds)
 * - pushWithinMin: a push older than this is no longer useful and is skipped (default PUSH_WINDOW_MIN)
 * - headline: a digest whose message starts with its own title line (with the count); the bell and the phone show that line as the title
 */
type NotificationGroup = "action" | "update";
type PushMode = "full" | "title" | "none";
export type LiveKey = "pendingPlans" | "pendingDoctorRequests" | "activeServiceRequests" | "overdueTasks" | "overdueFollowups"
  | "pendingExpenses" | "passwordResets" | "late" | "followups" | "todayPlan";
type LinkRow = { kind: string; action_url?: string | null; plan_id?: string | null; task_id?: string | null; entity_id?: string | null };

type Def = {
  title: string; icon: string; group: NotificationGroup; push: PushMode; priority: "high" | "normal";
  link: (n: LinkRow) => string; live?: LiveKey; daily?: true; pushWithinMin?: number; headline?: true;
};

const plan = (n: LinkRow) => n.plan_id ? `/plans?planId=${encodeURIComponent(n.plan_id)}` : "/plans";
const task = (n: LinkRow) => n.task_id ? `/tasks?view=full&task=${encodeURIComponent(n.task_id)}` : "/tasks?view=full";
const to = (href: string) => () => href;
const doctor = (n: LinkRow) => n.entity_id ? `/doctors/${encodeURIComponent(n.entity_id)}` : "/doctors";

const KINDS = {
  // plans
  plan_pending: { title: "خطة بانتظار اعتمادك", icon: "plans", group: "action", push: "full", priority: "high", link: plan, live: "pendingPlans" },
  plan_updated: { title: "تعديل على خطة بانتظار الاعتماد", icon: "plans", group: "action", push: "full", priority: "normal", link: plan, live: "pendingPlans" },
  plan_change_request: { title: "طلب تعديل على خطة معتمدة", icon: "edit", group: "action", push: "full", priority: "high", link: plan },
  plan_comment: { title: "ملاحظة على الخطة", icon: "plans", group: "update", push: "full", priority: "normal", link: plan },
  plan_approved: { title: "اعتُمدت الخطة", icon: "check", group: "update", push: "full", priority: "normal", link: plan },
  plan_rejected: { title: "رُفضت الخطة", icon: "x", group: "action", push: "full", priority: "high", link: plan },
  plan_needs_revision: { title: "الخطة تحتاج إلى تعديل", icon: "edit", group: "action", push: "full", priority: "high", link: plan },
  plan_change_approved: { title: "قُبل طلب تعديل الخطة", icon: "check", group: "update", push: "full", priority: "normal", link: plan },
  plan_change_rejected: { title: "رُفض طلب تعديل الخطة", icon: "x", group: "update", push: "full", priority: "normal", link: plan },
  plan_draft: { title: "مسودة خطة الأسبوع القادم", icon: "plans", group: "action", push: "full", priority: "normal", link: plan },
  plan_remind: { title: "تذكير بإرسال خطة الأسبوع", icon: "plans", group: "action", push: "full", priority: "high", link: to("/plans"), daily: true },
  month_prep: { title: "تجهيز الشهر", icon: "calendar", group: "action", push: "full", priority: "normal", link: to("/plans?tab=month") },
  daily_plan: { title: "زيارات اليوم", icon: "calendar", group: "update", push: "full", priority: "normal", link: plan },
  // expenses (owner and reps only)
  expense_pending: { title: "مصروف بانتظار اعتمادك", icon: "wallet", group: "action", push: "title", priority: "high", link: to("/expenses?tab=review"), live: "pendingExpenses" },
  expense_approved: { title: "اعتُمد مصروف", icon: "wallet", group: "update", push: "title", priority: "normal", link: to("/expenses") },
  expense_rejected: { title: "رُفض مصروف", icon: "wallet", group: "update", push: "title", priority: "high", link: to("/expenses") },
  expense_reimbursed: { title: "صُرف مستحق", icon: "wallet", group: "update", push: "title", priority: "normal", link: to("/expenses") },
  // custody (the owner hands it, the rep confirms receipt)
  custody_issued: { title: "عهدة جديدة باسمك", icon: "receipt", group: "action", push: "title", priority: "normal", link: to("/custody") },
  // orders from visits (reviewed in the admin inbox)
  order_pending: { title: "طلبية بانتظار الاعتماد", icon: "samples", group: "action", push: "full", priority: "high", link: to("/admin") },
  order_approved: { title: "اعتُمدت الطلبية", icon: "samples", group: "update", push: "full", priority: "normal", link: to("/visits") },
  order_rejected: { title: "رُفضت الطلبية", icon: "samples", group: "update", push: "full", priority: "high", link: to("/visits") },
  // «الأوردرات»: rep → manager → approval → printing → delivery (lib/orders); no price or amount in the message
  sale_order_waiting: { title: "أوردر ينتظرك", icon: "receipt", group: "action", push: "full", priority: "high", link: to("/orders") },
  sale_order_returned: { title: "أوردر راجع للتعديل", icon: "edit", group: "action", push: "full", priority: "high", link: to("/orders") },
  sale_order_update: { title: "تحديث على أوردر", icon: "receipt", group: "update", push: "full", priority: "normal", link: to("/orders") },
  // requests, HR and signatures
  service_request_created: { title: "طلب جديد", icon: "requests", group: "action", push: "title", priority: "high", link: to("/admin/requests"), live: "activeServiceRequests" },
  service_request_updated: { title: "تحديث على طلبك", icon: "requests", group: "update", push: "title", priority: "normal", link: to("/requests") },
  service_request_comment: { title: "رد على طلب", icon: "requests", group: "update", push: "title", priority: "normal", link: to("/requests") },
  service_request_cancelled: { title: "أُلغي طلب", icon: "requests", group: "update", push: "full", priority: "normal", link: to("/admin/requests") },
  document_signed: { title: "وُقّع المستند", icon: "signature", group: "update", push: "full", priority: "normal", link: to("/library") },
  sign_request: { title: "طلب توقيع", icon: "signature", group: "action", push: "full", priority: "high", link: to("/library?view=signreq") },
  sign_request_rejected: { title: "رُفض طلب التوقيع", icon: "signature", group: "update", push: "title", priority: "normal", link: to("/library?view=signreq") },
  sign_request_done: { title: "اكتمل التوقيع", icon: "signature", group: "update", push: "full", priority: "normal", link: to("/library?view=signreq") },
  // doctor requests (the rep's requests are on the doctors page)
  doctor_request_approved: { title: "قُبل طلب الطبيب", icon: "doctors", group: "update", push: "full", priority: "normal", link: to("/doctors?tab=requests") },
  doctor_request_rejected: { title: "رُفض طلب الطبيب", icon: "doctors", group: "update", push: "full", priority: "high", link: to("/doctors?tab=requests") },
  doctor_request_pending: { title: "عُدّل طلب الطبيب", icon: "doctors", group: "update", push: "full", priority: "normal", link: to("/doctors?tab=requests") },
  // help requests and appointments
  collaboration_request: { title: "طلب مساعدة", icon: "reps", group: "action", push: "full", priority: "high", link: to("/calendar") },
  collaboration_update: { title: "تحديث على طلب المساعدة", icon: "reps", group: "update", push: "full", priority: "normal", link: to("/calendar") },
  calendar_confirmed: { title: "تأكّد الموعد", icon: "calendar", group: "update", push: "full", priority: "normal", link: to("/calendar") },
  calendar_24h: { title: "موعد غدًا", icon: "clock", group: "update", push: "full", priority: "normal", link: to("/calendar"), pushWithinMin: 12 * 60 },
  calendar_1h: { title: "موعد بعد ساعة", icon: "clock", group: "update", push: "full", priority: "high", link: to("/calendar"), pushWithinMin: 60 },
  calendar_15m: { title: "موعد بعد ربع ساعة", icon: "clock", group: "update", push: "full", priority: "high", link: to("/calendar"), pushWithinMin: 15 },
  // tasks
  assigned: { title: "مهمة جديدة", icon: "tasks", group: "action", push: "full", priority: "high", link: task },
  reminder: { title: "مهمة تستحق غدًا", icon: "tasks", group: "action", push: "full", priority: "normal", link: task },
  overdue: { title: "مهمة متأخرة", icon: "tasks", group: "action", push: "full", priority: "high", link: task, live: "overdueTasks" },
  goal_behind: { title: "هدف متأخر عن المعدل", icon: "tasks", group: "action", push: "full", priority: "normal", link: task },
  update: { title: "تحديث على مهمة", icon: "tasks", group: "update", push: "none", priority: "normal", link: task },
  completed: { title: "أُنجزت مهمة", icon: "check", group: "update", push: "full", priority: "normal", link: task },
  failed: { title: "تعذّر إنجاز مهمة", icon: "tasks", group: "update", push: "full", priority: "high", link: task },
  comment: { title: "تعليق على مهمة", icon: "tasks", group: "update", push: "full", priority: "normal", link: task },
  // visits
  visit_review: { title: "تقييم زيارة", icon: "star", group: "update", push: "full", priority: "normal", link: to("/visits") },
  // field coaching: the coach shared a ride report with the rep (the rep presses «اطّلعت» on it)
  coaching_shared: { title: "تقرير مرافقة ميدانية", icon: "trophy", group: "action", push: "full", priority: "normal", link: (n) => n.entity_id ? `/coaching/${encodeURIComponent(n.entity_id)}` : "/coaching" },
  visit_weekly_report: { title: "التقرير الأسبوعي للزيارات", icon: "reports", group: "update", push: "full", priority: "normal", link: (n) => n.entity_id ? `/library?file=${encodeURIComponent(n.entity_id)}` : "/library", daily: true },
  // the reps' daily PDF reports in the library (owner only; title-only push: rep names and numbers stay off the lock screen)
  visit_daily_report: { title: "تقارير زيارات اليوم", icon: "reports", group: "update", push: "title", priority: "normal", link: to("/library"), daily: true },
  // the monthly executive report in the library (owner only; title-only push); one per month, keyed by the month's first day
  exec_monthly_report: { title: "التقرير التنفيذي الشهري", icon: "reports", group: "update", push: "title", priority: "normal", link: (n) => n.entity_id ? `/library?file=${encodeURIComponent(n.entity_id)}` : "/library", daily: true },
  // the monthly competitor research found changes to review (owner only); one per run
  competitor_research: { title: "تحديثات مقترحة للمنافسين", icon: "flag", group: "action", push: "full", priority: "normal", link: to("/sales?tab=competitors&view=proposals") },
  // summaries and reports
  morning_summary: { title: "ملخص الصباح", icon: "sparkle", group: "update", push: "title", priority: "normal", link: to("/admin"), daily: true },
  smart_daily: { title: "اقتراحات اليوم", icon: "sparkle", group: "update", push: "none", priority: "normal", link: to("/"), daily: true },
  sales_pace: { title: "متابعة وتيرة البيع", icon: "sales", group: "update", push: "title", priority: "normal", link: to("/sales"), daily: true },
  week_wrap: { title: "حصيلة الأسبوع", icon: "trophy", group: "update", push: "full", priority: "normal", link: to("/plans?tab=score"), daily: true },
  report_week: { title: "تقرير الأسبوع", icon: "reports", group: "update", push: "title", priority: "normal", link: to("/admin/reports"), daily: true },
  report_month: { title: "تقرير الشهر", icon: "reports", group: "update", push: "title", priority: "normal", link: to("/admin/reports"), daily: true },
  report_drop: { title: "تراجع في المبيعات", icon: "warn", group: "update", push: "title", priority: "high", link: to("/admin/reports?view=sales"), daily: true },
  // the customers who stopped ordering, one digest a day (lib/report-notify); title-only push: the amounts stay off the lock screen
  report_alert: { title: "عميل توقف عن الطلب", icon: "warn", group: "update", push: "title", priority: "high", link: to("/admin/reports?view=market"), daily: true, headline: true },
  // the owner's alerts (lib/owner-alerts): a morning digest per kind, and a doctor on a competitor at once
  a_doctor_unvisited: { title: "أطباء مهمون دون زيارة", icon: "doctors", group: "update", push: "full", priority: "normal", link: to("/doctors?q=A"), daily: true, headline: true },
  sales_opportunity: { title: "فرص بيع", icon: "sparkle", group: "update", push: "full", priority: "normal", link: to("/doctors?tag=hot"), daily: true, headline: true },
  competitor_current: { title: "طبيب يستخدم منتجًا منافسًا", icon: "flag", group: "update", push: "full", priority: "high", link: doctor },
  // «أطباء التركيز» (lib/focus): the owner's late doctors, and the reps' notice that the list changed
  focus_overdue: { title: "أطباء التركيز دون زيارة", icon: "doctors", group: "action", push: "full", priority: "high", link: to("/doctors?tab=focus"), daily: true, headline: true },
  focus_list: { title: "قائمة أطباء التركيز", icon: "doctors", group: "update", push: "full", priority: "normal", link: to("/doctors?tab=focus"), daily: true },
  monthly_report: { title: "التقرير الشهري جاهز", icon: "reports", group: "update", push: "full", priority: "normal", link: to("/reports/monthly") },
  // system
  daftra_sync_failed: { title: "تعذّرت مزامنة دفترة", icon: "alert", group: "action", push: "full", priority: "high", link: to("/sales?tab=settings") },
  password_reset_request: { title: "طلب إعادة تعيين كلمة المرور", icon: "account", group: "action", push: "title", priority: "high", link: to("/admin/reps"), live: "passwordResets" },
  deploy_failed: { title: "تعذّر نشر التحديث", icon: "alert", group: "action", push: "full", priority: "high", link: to("/admin") },
  // system health (owner only, lib/app-health): one errors digest a day when new error groups appear or a count spikes,
  // a stale daily backup, and the app not answering its health check (sent by the reminder worker)
  app_errors: { title: "أخطاء في البرنامج", icon: "alert", group: "update", push: "full", priority: "normal", link: to("/admin/system"), daily: true, headline: true },
  backup_stale: { title: "النسخة الاحتياطية متأخرة", icon: "warn", group: "action", push: "full", priority: "high", link: to("/admin/system"), daily: true },
  app_down: { title: "البرنامج لا يستجيب", icon: "alert", group: "action", push: "full", priority: "high", link: to("/admin/system") },
} as const satisfies Record<string, Def>;

export type NotificationKind = keyof typeof KINDS;
export const NOTIFICATION_KINDS = Object.keys(KINDS) as NotificationKind[];
const isNotificationKind = (k: string): k is NotificationKind => Object.hasOwn(KINDS, k);

const FALLBACK: Def = { title: "إشعار", icon: "bell", group: "update", push: "full", priority: "normal", link: to("/") };
/** The definition of a kind; rows of an unknown (retired) kind read as a plain update. */
export function kindDef(kind: string): Def { return isNotificationKind(kind) ? KINDS[kind] : FALLBACK; }

/** What the bell and the phone show: the kind's title over the message, or a headline kind's own first line over the rest. */
export function notificationText(kind: string, message: string): { title: string; body: string } {
  const def = kindDef(kind);
  if (!def.headline) return { title: def.title, body: message };
  const i = message.indexOf("\n");
  return i < 0 ? { title: message, body: "" } : { title: message.slice(0, i), body: message.slice(i + 1) };
}

const kindsWhere = (pred: (d: Def) => boolean) => NOTIFICATION_KINDS.filter(k => pred(KINDS[k]));
/** Kinds that need the reader («تحتاج إجراءك»); everything else is an update. */
export const ACTION_KINDS = kindsWhere(d => d.group === "action");
/** Kinds sent once per person per day (must equal the predicate of task_notifications_daily_job_unique, migration 092). */
export const DAILY_KINDS = kindsWhere(d => "daily" in d);

/** Pushes older than this (minutes since created, or since a snooze ended) are skipped: a long outage does not flood the phone. */
export const PUSH_WINDOW_MIN = 12 * 60;

/** Pages removed from the app: old stored links to them fall back to the kind's own destination. */
const RETIRED = /^\/(?:visits\/log|admin\/(?:rep|doctor-stats|document-signing))(?:\/|$)/;
/** Top-level sections of the app a stored link may point to ('' is the home page). */
const APP_SECTIONS = new Set(["", "orders", "admin", "requests", "plans", "tasks", "calendar", "library", "visits", "expenses", "doctors", "daftra-sales", "work", "sales", "products", "account", "my", "reports", "custody", "coaching"]);

/** Where a notification opens: its stored in-app link when safe and current, otherwise the kind's own destination. */
export function notificationHref(n: LinkRow, role: string): string {
  const explicit = n.action_url;
  if (explicit && explicit.startsWith("/") && !explicit.startsWith("//") && !explicit.includes("\\")) {
    const path = explicit.split(/[?#]/)[0], first = path.split("/")[1] ?? "";
    // a bare /tasks redirects to /work and would lose the task; RETIRED pages no longer exist
    if (APP_SECTIONS.has(first) && path !== "/tasks" && !RETIRED.test(path)) return explicit;
  }
  if (isNotificationKind(n.kind)) return KINDS[n.kind].link(n);
  return role === "sales_rep" ? "/" : "/admin";
}
