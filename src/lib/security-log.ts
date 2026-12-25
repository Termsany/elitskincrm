import { query } from "@/lib/db";

/** Sign-in and password events, kept in «سجل التغييرات» (audit_logs) under «الدخول والأمان». Never a password, token or typed e-mail. */
export type SecurityAction = "login" | "login_failed" | "login_blocked" | "logout" | "password_reset" | "password_reset_requested" | "password_change_failed";
type Db = { query: (sql: string, params: unknown[]) => Promise<unknown> };

/** Best effort: a failure to record never stops the request it describes. `userId` is the account concerned, `actorId` who did it (none for a failed sign-in). */
export async function logSecurity(action: SecurityAction, e: { userId?: string | null; actorId?: string | null; name?: string | null; ip?: string; note?: string }, db: Db = { query }) {
  const details = [e.name, e.note, e.ip ? `IP ${e.ip}` : ""].filter(Boolean).join(" · ").replace(/[\u0000-\u001f]/g, " ").slice(0, 300);
  if (action !== "login" && action !== "logout") console.warn(`[security] ${action} user=${e.userId || "-"} ip=${(e.ip || "-").replace(/[^\w.:-]/g, "")}`);
  try { await db.query("INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,$2,'security',$3,$4)", [e.actorId ?? null, action, e.userId ?? "", details]); }
  catch (x) { console.error("[security] event not stored:", (x as { code?: string }).code || (x as Error).name); }
}
/** Whether this account signed in from this address in the last 30 days. */
export async function knownAddress(userId: string, ip: string) {
  return !!(await query("SELECT 1 FROM audit_logs WHERE entity='security' AND action='login' AND actor_id=$1 AND details LIKE '%IP ' || $2 AND created_at > now() - interval '30 days' LIMIT 1", [userId, ip])).rowCount;
}
