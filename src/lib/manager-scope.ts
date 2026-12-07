/**
 * Sales manager scope. A sales manager acts as an admin across sales work, except on these paths,
 * where the session reports the real role ("sales_manager") so every admin check there fails closed.
 * He never sees salary, HR, rep expenses, rep custody, password resets, company finance, clinic balances, promo spend or product cost.
 */
const DENY_ALL = [
  "/accounts", "/daftra-sales", "/api/admin/finance", "/api/admin/daftra", "/api/admin/dashboard/daftra", // company accounts
  "/api/clinics/account", "/api/clinics/balances",                                          // clinic balances and receivables
  "/expenses", "/api/expenses", "/api/admin/expenses",                                       // company spending
  "/custody", "/api/custody", "/admin/custody", "/api/admin/custody",                        // rep custody (cash, samples, assets): owner and rep only
  "/library", "/api/library", "/requests", "/api/requests", // company documents & signatures
  "/api/admin/visits/pdf", "/api/admin/visits/daily-report",                                // visit report PDFs: the owner's, kept in his library
  "/api/admin/reports/executive",                                                            // the monthly executive report (PDF, library): owner only
  "/admin/products", "/api/admin/products",                                                  // products & prices master data
  "/api/admin/reps", "/api/hr-requests", "/api/admin/merge", "/api/admin/password-resets", // rep accounts, pay and lifecycle; leave and salary deductions
];
/** Per-record paths of the same kind: a doctor's clinic account (balance and open invoices). */
const DENY_MATCH = [/^\/api\/doctors\/[^/?]+\/account(?:$|[/?])/];
/** Reading is fine, changes are not: user accounts (create, roles, passwords), the rep score weights, and sales targets, product owners and nudges. */
const DENY_WRITE = ["/api/admin/users", "/api/plans/score", "/api/sales", "/api/admin/sales", "/api/competitors/profiles", "/api/competitors/proposals", "/api/competitors/research"];
/** Deleting is the owner's alone: a visit (its samples and orders go with it). */
const DENY_DELETE = ["/api/visits"];
const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}?`);
export function managerDenied(path: string, method = "GET") {
  const p = (path || "/").split("#")[0];
  if (DENY_ALL.some(b => under(p, b)) || DENY_MATCH.some(r => r.test(p))) return true;
  const m = method.toUpperCase();
  if (m === "DELETE" && DENY_DELETE.some(b => under(p, b))) return true;
  return m !== "GET" && m !== "HEAD" && DENY_WRITE.some(b => under(p, b));
}
