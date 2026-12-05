export type VisitStatusTone = "success" | "info" | "danger" | "warn" | "neutral";
export type VisitStatusMeta = { label: string; tone: VisitStatusTone; icon: string };

/**
 * The one definition of a visit's status, used by every screen, export and report (no db import, so client code can use it).
 * - Done (counts as a visit): completed, or the legacy follow_up value.
 * - postponed: the rep reached the clinic but the visit was put off («تأجلت»). Not a visit.
 * - planned: legacy rows written before «تأجلت» had its own status. Not a visit.
 * - cancelled: not a visit.
 */
export const DONE_STATUSES = ["completed", "follow_up"] as const;
/** SQL list of the done statuses, for `status::text IN …`. */
export const DONE_SQL = `(${DONE_STATUSES.map(s => `'${s}'`).join(",")})`;
export const isDoneStatus = (status: string | null | undefined) => (DONE_STATUSES as readonly string[]).includes(String(status));
/** Statuses a rep can record on a visit. */
export const ENTRY_STATUSES = ["completed", "postponed", "cancelled"] as const;
/** Older app builds sent «تأجلت» as `planned`; store it as `postponed`. */
export const entryStatus = (s: string) => (s === "planned" ? "postponed" : s);

export const VISIT_STATUS: Record<string, VisitStatusMeta> = {
  completed: { label: "مكتملة", tone: "success", icon: "check" },
  follow_up: { label: "مكتملة مع متابعة", tone: "success", icon: "check" },
  postponed: { label: "مؤجلة", tone: "warn", icon: "clock" },
  planned: { label: "مجدولة", tone: "info", icon: "clock" },
  cancelled: { label: "ملغاة", tone: "danger", icon: "x" },
};

export function getVisitStatusMeta(status: string): VisitStatusMeta {
  return VISIT_STATUS[status] || { label: "غير محددة", tone: "neutral", icon: "all" };
}
/** Chip classes per tone, for status pills on light surfaces. */
export const STATUS_CHIP: Record<VisitStatusTone, string> = {
  success: "bg-emerald-50 text-emerald-800 border-emerald-200", info: "bg-sky-50 text-sky-800 border-sky-200",
  warn: "bg-amber-50 text-amber-800 border-amber-200", danger: "bg-red-50 text-red-800 border-red-200", neutral: "bg-slate-50 text-slate-700 border-slate-200",
};
/** Arabic label of a visit status (the raw value when unknown). */
export const visitStatusLabel = (status: string) => VISIT_STATUS[status]?.label || status;

export function canEditVisit({
  isAdmin,
  userId,
  visit,
  now = Date.now(),
}: {
  isAdmin: boolean;
  userId: string;
  visit: { sales_rep_id: string; visited_at: string; created_at?: string };
  now?: number;
}): boolean {
  if (isAdmin) return true;
  if (visit.sales_rep_id !== userId) return false;
  // the server measures the 24h window from when the visit was recorded (visited_at can be back-dated)
  const age = now - new Date(visit.created_at || visit.visited_at).getTime();
  return age >= 0 && age < 24 * 60 * 60 * 1000;
}

export function buildVisitQuery(filters: { q: string; repId: string; status: string; from: string; to: string }): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.repId) params.set("repId", filters.repId);
  if (filters.status) params.set("status", filters.status);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  params.set("limit", "100");
  return params.toString();
}
