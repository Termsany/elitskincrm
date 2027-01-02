/**
 * The access class of every API handler, in one table. tests/route-access.test.ts fails when a route file exports a handler
 * that is not listed here, so a new route cannot ship without someone deciding who may call it.
 */
export type Access = "public" | "shared-key" | "cron" | "cron+staff" | "owner" | "staff" | "own" | "user";

const BY_CLASS: Record<Access, readonly string[]> = {
  // No session: sign-in, the health probe and the public document check.
  "public": [
    "POST /api/auth/forgot", "POST /api/auth/login", "POST /api/auth/logout", "GET /api/health", "GET /api/verify",
  ],
  // Machine routes for «المالية»: the x-api-key header (lib/shared-key), never a cookie.
  "shared-key": [
    "GET /api/shared/coverage", "GET /api/shared/custody", "GET /api/shared/doctors", "GET /api/shared/field-samples", "GET /api/shared/payroll", "GET /api/shared/targets",
  ],
  // Scheduled jobs: the CRON_SECRET bearer only; no session opens them.
  "cron": [
    "GET /api/admin/daftra/sync", "GET /api/admin/owner-alerts", "GET /api/admin/reports/executive", "GET /api/admin/system-watch", "GET /api/admin/visits/daily-report",
    "GET /api/calendar/reminders", "GET /api/competitors/research", "GET /api/plans/auto", "GET /api/push/dispatch", "GET /api/reports/monthly/notify",
    "GET /api/tasks/reminders",
  ],
  // A scheduled job that the owner or the sales manager may also run from the app.
  "cron+staff": [
    "GET /api/admin/morning-summary", "POST /api/admin/morning-summary", "GET /api/admin/smart-daily", "POST /api/admin/smart-daily",
    "GET /api/admin/visits/weekly-report", "POST /api/admin/visits/weekly-report",
  ],
  // The owner only. A rep and the sales manager are refused.
  "owner": [
    "GET /api/admin/custody", "POST /api/admin/custody", "PUT /api/admin/market", "POST /api/admin/period-close", "GET /api/admin/daftra/runs", "POST /api/admin/daftra/sync", "GET /api/admin/doctor-archive", "POST /api/admin/doctor-archive",
    "GET /api/admin/doctor-import", "POST /api/admin/doctor-import", "POST /api/admin/doctor-import/undo", "GET /api/admin/expenses/categories",
    "PATCH /api/admin/expenses/categories", "GET /api/admin/expenses/export", "POST /api/admin/expenses/review", "DELETE /api/admin/finance/ai/settings",
    "GET /api/admin/finance/ai/settings", "POST /api/admin/finance/ai/settings", "PUT /api/admin/finance/ai/settings", "GET /api/admin/finance/branches",
    "POST /api/admin/finance/branches", "PUT /api/admin/finance/branches", "GET /api/admin/finance/links", "POST /api/admin/finance/links",
    "PUT /api/admin/finance/links", "POST /api/admin/expenses/destinations", "PATCH /api/admin/expenses/destinations", "GET /api/admin/merge", "POST /api/admin/merge", "PUT /api/admin/merge", "POST /api/admin/owner-alerts",
    "GET /api/admin/password-resets", "POST /api/admin/password-resets", "POST /api/admin/products", "DELETE /api/admin/products/[id]", "PATCH /api/admin/products/[id]",
    "POST /api/admin/products/[id]/brochures", "DELETE /api/admin/products/[id]/image", "GET /api/admin/products/[id]/image", "POST /api/admin/products/[id]/image",
    "DELETE /api/admin/products/brochures/[bid]", "PATCH /api/admin/products/brochures/[bid]", "POST /api/admin/products/reorder", "GET /api/admin/products/studio",
    "POST /api/admin/reports/executive", "GET /api/admin/reports/executive/pdf", "PATCH /api/admin/reps/[id]", "PATCH /api/admin/reps/[id]/lifecycle",
    "POST /api/admin/reps/[id]/lifecycle", "GET /api/admin/reps/[id]/house", "POST /api/admin/reps/[id]/house", "PUT /api/admin/sales/items", "POST /api/admin/sales/distributor", "POST /api/admin/sales/pace-notify", "POST /api/admin/users", "DELETE /api/admin/users/[id]",
    "PATCH /api/admin/users/[id]", "POST /api/admin/visits/daily-report", "GET /api/admin/visits/pdf", "POST /api/competitors/profiles",
    "POST /api/competitors/proposals", "POST /api/competitors/research", "PUT /api/hr-requests", "PATCH /api/hr-requests/[id]", "PATCH /api/library/[id]",
    "PUT /api/plans/score", "PUT /api/plans/score/card", "GET /api/admin/sales/compare", "PATCH /api/requests/[id]", "PUT /api/orders/settings", "POST /api/focus", "GET /api/admin/doctors/[id]", "DELETE /api/admin/doctors/[id]", "PATCH /api/focus", "DELETE /api/focus", "GET /api/stock", "PUT /api/smart", "DELETE /api/visits/[id]",
  ],
  // The owner and the sales manager (sales work). A rep is refused.
  "staff": [
    "GET /api/admin/dashboard", "GET /api/admin/decisions", "GET /api/admin/home-cards", "GET /api/admin/home-pace", "GET /api/admin/home-tree", "GET /api/admin/status", "POST /api/admin/doctors", "PATCH /api/admin/doctors/[id]", "GET /api/admin/doctors/[id]/clinics", "POST /api/admin/doctors/[id]/clinics", "DELETE /api/admin/doctors/[id]/clinics", "PATCH /api/admin/orders/[id]",
    "POST /api/admin/reports/ai", "GET /api/admin/reports/clinic", "GET /api/admin/reports/hub", 
    "GET /api/admin/reports/workbook", "GET /api/admin/sales/clinics-report",
    "GET /api/admin/sales/items", "GET /api/admin/search", "GET /api/admin/visits/intel", "GET /api/admin/commitment", "GET /api/admin/team-board", "GET /api/admin/sales/distributor", "GET /api/admin/visits/clinic-coverage", "GET /api/admin/market", "GET /api/admin/period-close", "GET /api/admin/visits/reconcile", "POST /api/admin/visits/reconcile", "GET /api/admin/visits/report", "POST /api/admin/visits/report",
    "GET /api/admin/visits/today", "GET /api/admin/visits/v/[id]", "DELETE /api/admin/visits/v/[id]/pin", "POST /api/admin/visits/v/[id]/pin",
    "POST /api/admin/visits/v/[id]/review", "PATCH /api/agenda/requests/[id]", "POST /api/coaching", "GET /api/competitors", "POST /api/competitors",
    "GET /api/competitors/profiles", "GET /api/competitors/proposals", "PATCH /api/doctor-requests/[id]", "GET /api/doctors/hub/export", "GET /api/exports/tasks",
    "GET /api/plans/coverage", "POST /api/plans/frequencies", "POST /api/plans/remind", "POST /api/plans/month/remind", "GET /api/plans/team", "GET /api/smart", "POST /api/tasks",
    "DELETE /api/tasks/[id]",
  ],
  // A signed-in user on his own records (the owner on everyone's). Sensitive area: manager-scope strips the sales manager's admin role here.
  "own": [
    "GET /api/clinics/account", "GET /api/clinics/balances", "GET /api/custody", "POST /api/custody/ack", "GET /api/custody/files/[id]", "GET /api/doctors/[id]/account",
    "GET /api/expenses", "POST /api/expenses", "DELETE /api/expenses/[id]", "PATCH /api/expenses/[id]", "POST /api/expenses/[id]/receipts",
    "GET /api/expenses/[id]/receipts/[receiptId]", "GET /api/hr-requests", "POST /api/hr-requests", "GET /api/library", "POST /api/library", "GET /api/library/[id]",
    "GET /api/library/assets", "POST /api/library/assets", "DELETE /api/library/assets/[id]", "GET /api/library/assets/[id]", "PATCH /api/library/assets/[id]",
    "POST /api/library/delete", "GET /api/library/file/[src]/[id]", "POST /api/library/sign", "GET /api/library/sign-requests", "POST /api/library/sign-requests",
    "PATCH /api/library/sign-requests/[id]", "GET /api/library/trash", "DELETE /api/library/trash/[id]", "POST /api/library/trash/[id]", "GET /api/requests",
    "POST /api/requests", "GET /api/requests/[id]", "GET /api/requests/[id]/activity", "POST /api/requests/[id]/activity", "POST /api/requests/[id]/cancel",
    "POST /api/sales", "DELETE /api/visits/checkins/[id]",
  ],
  // Any signed-in user; the handler limits rows to what the caller may see.
  "user": [
    "POST /api/account/password", "GET /api/agenda", "POST /api/agenda/plan-items", "DELETE /api/agenda/plan-items/[id]", "PATCH /api/agenda/plan-items/[id]",
    "DELETE /api/agenda/requests/[id]", "POST /api/calendar", "PATCH /api/calendar/[id]", "GET /api/coaching", "DELETE /api/coaching/[id]", "GET /api/coaching/[id]",
    "PATCH /api/coaching/[id]", "POST /api/coaching/[id]", "GET /api/collaboration-requests", "POST /api/collaboration-requests",
    "PATCH /api/collaboration-requests/[id]", "GET /api/competitors/battle", "POST /api/detailing", "GET /api/doctor-requests", "POST /api/doctor-requests",
    "GET /api/doctors", "GET /api/doctors/[id]/competitors", "GET /api/doctors/[id]/stages", "GET /api/doctors/hub", "POST /api/doctors/pauses", "GET /api/exports/plans",
    "PATCH /api/followups", "POST /api/followups", "GET /api/me/dash-snooze", "PUT /api/me/dash-snooze", "POST /api/my/device", "GET /api/my/followups",
    "PATCH /api/my/followups", "GET /api/my/home", "GET /api/my/next-doctor", "DELETE /api/my/office-time", "GET /api/my/office-time", "POST /api/my/office-time",
    "GET /api/my/visit-stats", "GET /api/notifications", "PATCH /api/notifications", "GET /api/plans", "DELETE /api/plans/[id]", "GET /api/plans/[id]",
    "PATCH /api/plans/[id]", "POST /api/plans/[id]/comments", "DELETE /api/plans/auto", "POST /api/plans/auto", "DELETE /api/plans/days", "POST /api/plans/days",
    "GET /api/plans/month", "POST /api/plans/month", "GET /api/plans/score", "GET /api/plans/score/card", "GET /api/my/collection", "POST /api/my/collection", "POST /api/plans/score/card", "GET /api/forecast", "POST /api/forecast", "GET /api/opportunities", "POST /api/opportunities", "PUT /api/opportunities", "GET /api/opportunities/[id]", "PATCH /api/opportunities/[id]", "GET /api/plans/week", "GET /api/products/[id]/image", "GET /api/products/brochures/[bid]", "GET /api/products/catalog", "GET /api/push/key",
    "DELETE /api/push/subscribe", "POST /api/push/subscribe", "POST /api/push/test", "POST /api/reports/monthly/summary", "GET /api/sales", "GET /api/tasks",
    "GET /api/tasks/[id]", "PATCH /api/tasks/[id]", "POST /api/tasks/[id]/attachments", "GET /api/tasks/[id]/attachments/[attachmentId]",
    "PATCH /api/tasks/[id]/checklist", "POST /api/tasks/[id]/checklist", "POST /api/tasks/[id]/comments", "GET /api/visits", "POST /api/visits", "PATCH /api/visits/[id]",
    "POST /api/visits/[id]/attachments", "GET /api/visits/[id]/attachments/[attachmentId]", "GET /api/visits/checkins", "POST /api/visits/checkins",
    "GET /api/orders", "POST /api/orders", "PATCH /api/orders/[id]", "GET /api/orders/options", "POST /api/orders/clients", "GET /api/visits/context", "GET /api/visits/clinic-doctors", "GET /api/focus", "POST /api/visits/clinic-doctors", "GET /api/work-items",
  ],
};

export const ROUTE_ACCESS: ReadonlyMap<string, Access> = new Map(
  (Object.entries(BY_CLASS) as Array<[Access, readonly string[]]>).flatMap(([access, keys]) => keys.map(k => [k, access] as const)));
/** Keys listed more than once (a handler has exactly one class). */
export const DUPLICATE_KEYS = Object.values(BY_CLASS).flat().filter((k, i, all) => all.indexOf(k) !== i);
