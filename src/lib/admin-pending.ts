/**
 * The one definition of "waiting for the admin", as SQL conditions (no db import, so client code can use it).
 * The decisions queue on /work (lib/admin-dashboard `inbox`, summarized on the home), the bell (lib/admin-action-center)
 * and the report hub all count these, so the same item is counted the same way everywhere.
 */

/** Employee requests (leave, exit & re-entry visa, salary advance, salary letter); owner only, never the sales manager. */
export const HR_KINDS = ["leave", "exit_reentry", "advance", "salary_letter"] as const;
/** HR request states still awaiting the owner's decision. */
export const HR_OPEN_STATUSES = ["pending", "in_progress", "needs_info", "reopened", "deferred"];
const list = (xs: readonly string[]) => xs.map(x => `'${x}'`).join(",");

/** A plan sent for approval. */
export const pendingPlanSql = (p = "p") => `${p}.status::text='pending'`;
/** A request to add or edit a doctor. */
export const pendingDoctorRequestSql = (d = "d") => `${d}.status='pending'`;
/** A general (non-HR) request the admin still has to move: new, reopened, in progress, approved but not done, or deferred. */
export const pendingServiceRequestSql = (r = "r") =>
  `${r}.kind NOT IN (${list(HR_KINDS)}) AND ${r}.status IN ('pending','reopened','in_progress','approved','deferred')`;
/** An HR request awaiting a decision, or an approved visa or salary letter still to be issued. */
export const pendingHrRequestSql = (r = "r") =>
  `${r}.kind IN (${list(HR_KINDS)}) AND (${r}.status IN ('pending','reopened','in_progress','deferred') OR (${r}.status='approved' AND ${r}.kind IN ('exit_reentry','salary_letter')))`;
/** An open, not archived task past its due date (`today` is an SQL date expression). */
export const overdueTaskSql = (today: string, t = "t") => `${t}.archived=false AND ${t}.status::text IN ('pending','in_progress') AND ${t}.due_date < ${today}`;

/** Inbox groups that are the owner's alone: the sales manager does not get them (rep expenses, signatures, HR). */
export const MANAGER_HIDDEN_GROUPS = ["expenses", "signs", "hr"];
/** The decision groups this viewer may see: the sales manager loses the owner's groups. */
export const groupsFor = <G extends { key: string }>(groups: G[], manager: boolean): G[] =>
  manager ? groups.filter(g => !MANAGER_HIDDEN_GROUPS.includes(g.key)) : groups;
