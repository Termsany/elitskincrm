import { query } from "@/lib/db";

/**
 * Security events in audit_logs (entity 'security'): sign-ins that worked, failed or were locked, sign-out, password
 * resets, and requests a signed-in user was refused. Only the kind of event, the account, the client address, the path
 * and a fixed note are kept — never a password, a token, a typed e-mail or the body. Writing the event must not break
 * the request, so a failure is logged by kind and swallowed.
 */
export type SecurityAction = "login_ok" | "login_failed" | "login_locked" | "logout" | "password_reset" | "password_reset_requested" | "password_change_failed" | "access_denied";

/** `actorId` is who did it (null when nobody proved who they are, as in a failed sign-in); `accountId` the account concerned. */
export async function securityEvent(action: SecurityAction, actorId: string | null, details: Record<string, string | number | boolean> = {}, accountId: string | null = actorId): Promise<void> {
  try {
    await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'security',$3,$4)",
      [actorId, action, accountId || "", JSON.stringify(details)]);
  } catch (e) {
    console.error(`[security-log] ${action}: ${(e as { code?: string })?.code || (e as Error)?.name || "error"}`);
  }
}

/** Whether this account signed in from this address in the last 30 days. */
export async function knownAddress(userId: string, ip: string): Promise<boolean> {
  return !!(await query("SELECT 1 FROM audit_logs WHERE entity='security' AND action='login_ok' AND actor_id=$1 AND position($2 in details) > 0 AND created_at > now() - interval '30 days' LIMIT 1",
    [userId, `"ip":${JSON.stringify(ip)}`])).rowCount;
}

// A refused request is recorded once per user and path every ten minutes, so a page that keeps asking cannot flood the log.
const seen = new Map<string, number>();
const EVERY_MS = 10 * 60 * 1000;
export async function accessDenied(actorId: string, path: string, method: string): Promise<void> {
  const key = `${actorId}:${method}:${path}`, now = Date.now();
  if ((seen.get(key) ?? 0) > now - EVERY_MS) return;
  if (seen.size > 2000) seen.clear();
  seen.set(key, now);
  await securityEvent("access_denied", actorId, { path: path.slice(0, 200), method });
}
