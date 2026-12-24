import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import { managerDenied } from './manager-scope';
import { query } from './db';
import { hashSessionToken } from './auth';
import type { AppRole } from './permissions';
export type SessionUser = { id: string; name: string; email: string; role: AppRole; product_ids: string[]; product_name: string | null; job_title: string; manager?: boolean };
const COOKIE = 'elite_session';
/** Per-request cached. A sales manager is reported as admin except on company-accounts paths (manager-scope). */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const r = await query<SessionUser>(`SELECT u.id,u.name,u.email,u.role,u.job_title,COALESCE(own.ids,'{}') product_ids,own.names product_name FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN LATERAL (SELECT array_agg(p.id::text ORDER BY p.sort_order, p.name) ids, string_agg(p.name, ' · ' ORDER BY p.sort_order, p.name) names FROM products p WHERE (p.rep_id=u.id OR p.shared_rep_id=u.id) AND p.active) own ON true WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true`, [hashSessionToken(token)]);
  const u = r.rows[0]; if (!u) return null;
  if (u.role !== 'sales_manager') return u;
  const h = await headers();
  const path = h.get('x-es-path'), method = h.get('x-es-method') || 'GET';
  if (!path) return { ...u, manager: true }; // no scope info → fail closed
  return managerDenied(path, method) ? { ...u, manager: true } : { ...u, role: 'admin', manager: true };
});
/** Hash of this request's session token (to keep the current session when revoking the others). */
export async function currentSessionHash() { const token = (await cookies()).get(COOKIE)?.value; return token ? hashSessionToken(token) : null; }
/** Signs the user out everywhere except, optionally, the session with this token hash. */
export async function revokeSessions(userId: string, keepHash: string | null = null, db: { query: (sql: string, params: unknown[]) => Promise<unknown> } = { query }) {
  await db.query('DELETE FROM sessions WHERE user_id=$1 AND ($2::text IS NULL OR token_hash<>$2)', [userId, keepHash]);
}
