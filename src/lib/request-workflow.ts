type RequestRole = 'admin' | 'sales_rep';
export type RequestStatus =
  | 'pending'
  | 'in_progress'
  | 'needs_info'
  | 'approved'
  | 'deferred'
  | 'completed'
  | 'rejected'
  | 'cancelled'
  | 'reopened'
  | 'closed';

export type WorkflowRequest = {
  requester_id: string;
  status: string;
  due_at: string | Date | null;
  assigned_to: string | null;
};

const adminTransitions: Record<string, RequestStatus[]> = {
  pending: ['in_progress', 'needs_info', 'approved', 'rejected', 'deferred'],
  reopened: ['in_progress', 'needs_info', 'approved', 'rejected', 'deferred'],
  in_progress: ['needs_info', 'approved', 'completed', 'rejected', 'deferred'],
  needs_info: ['in_progress', 'rejected', 'deferred'],
  approved: ['in_progress', 'completed', 'deferred'],
  deferred: ['in_progress', 'needs_info', 'approved', 'rejected'],
  completed: [],
};

const repTransitions: Record<string, RequestStatus[]> = {
  pending: ['cancelled'],
  in_progress: ['cancelled'],
  needs_info: ['pending', 'cancelled'],
  completed: ['reopened', 'closed'],
};

export function allowedRequestTransitions(role: RequestRole, from: string): RequestStatus[] {
  const map = role === 'admin' ? adminTransitions : repTransitions;
  return [...(map[from] || [])];
}

export function canTransitionRequest(role: RequestRole, from: string, to: string): boolean {
  return allowedRequestTransitions(role, from).includes(to as RequestStatus);
}

export function defaultRequestDueAt(priority: string, now = new Date()): Date {
  const hours: Record<string, number> = { urgent: 24, high: 48, normal: 72, low: 120 };
  return new Date(now.getTime() + (hours[priority] || hours.normal) * 60 * 60 * 1000);
}

export function requestSlaState(
  request: Pick<WorkflowRequest, 'status' | 'due_at'> & { kind?: string },
  now = new Date(),
): 'none' | 'on_track' | 'due_soon' | 'overdue' | 'closed' {
  if (!isOpenRequest(request)) return 'closed';
  if (!request.due_at) return 'none';
  const due = new Date(request.due_at).getTime();
  if (!Number.isFinite(due)) return 'none';
  const remaining = due - now.getTime();
  if (remaining < 0) return 'overdue';
  if (remaining <= 24 * 60 * 60 * 1000) return 'due_soon';
  return 'on_track';
}

/** Not finished yet: the request still sits in someone's queue (the work hub and the requests list count these). */
export const OPEN_REQUEST_STATUSES: RequestStatus[] = ['pending', 'in_progress', 'needs_info', 'approved', 'deferred', 'reopened'];
/** Leave and salary advances are settled once approved; letters and visas stay open until they are issued. */
const SETTLED_ON_APPROVAL = ['leave', 'advance'];
export const isOpenRequest = (r: { status: string; kind?: string }) =>
  (OPEN_REQUEST_STATUSES as string[]).includes(r.status) && !(r.status === 'approved' && SETTLED_ON_APPROVAL.includes(r.kind || ''));
/** isOpenRequest as an SQL condition on a service_requests alias. */
export const openRequestSql = (r = 'r') =>
  `${r}.status IN (${OPEN_REQUEST_STATUSES.map(s => `'${s}'`).join(',')}) AND NOT (${r}.status='approved' AND ${r}.kind IN (${SETTLED_ON_APPROVAL.map(k => `'${k}'`).join(',')}))`;

export const REQUEST_CATEGORIES: Record<string, string> = {
  general: 'عام', hr: 'موارد بشرية', products: 'منتجات', documents: 'مستندات', support: 'دعم',
  doctor: 'طبيب أو عيادة', visit: 'زيارة', plan: 'خطة', samples: 'عينات ومواد',
};
export const REQUEST_PRIORITY_LABEL: Record<string, string> = { low: 'منخفض', normal: 'عادي', high: 'مرتفع', urgent: 'عاجل' };

export const requestStatusLabel: Record<RequestStatus, string> = {
  pending: 'جديد',
  in_progress: 'قيد المعالجة',
  needs_info: 'يحتاج معلومات',
  approved: 'معتمد',
  deferred: 'مؤجل',
  completed: 'مكتمل',
  rejected: 'مرفوض',
  cancelled: 'ملغي',
  reopened: 'معاد فتحه',
  closed: 'مغلق',
};

/** An approved request can be revoked only before it takes effect: a leave before its first day, an advance before its first instalment month. */
export function canRevokeHrApproval(r: { kind: string; status: string; start_date: string | null }, today: string) {
  if (r.status !== "approved") return false;
  if (r.kind === "leave") return !!r.start_date && r.start_date > today;
  if (r.kind === "advance") return !!r.start_date && r.start_date.slice(0, 7) > today.slice(0, 7);
  return true; // a letter or visa not issued yet
}
