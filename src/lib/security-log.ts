import { query } from "@/lib/db";

/**
 * Security events in audit_logs (entity 'security'): sign-ins that worked, failed or were locked, and requests a
 * signed-in user was refused. Only the kind of event, the client address and the path are kept — never a password,
 * a token or the body. Writing the event must not break the request, so a failure is logged by kind and swallowed.
 */
export type SecurityAction = "login_ok" | "login_failed" | "login_locked" | "access_denied";

export async function securityEvent(action: SecurityAction, actorId: string | null, details: Record<string, string | number | boolean> = {}): Promise<void> {
  try {
    await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'security',$3,$4)",
      [actorId, action, actorId || "", JSON.stringify(details)]);
  } catch (e) {
    console.error(`[security-log] ${action}: ${(e as { code?: string })?.code || (e as Error)?.name || "error"}`);
  }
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
