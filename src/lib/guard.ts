import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { getCurrentUser, type SessionUser } from '@/lib/session';
import { accessDenied } from '@/lib/security-log';

type Guard = { user: SessionUser; denied: null } | { user: null; denied: NextResponse };
const deny = (status: 401 | 403): Guard => ({ user: null, denied: NextResponse.json({ error: status === 401 ? 'غير مسجل الدخول' : 'غير مسموح' }, { status }) });
/** A signed-in user was refused: record who asked for what (path and method only), then answer 403. */
async function refuse(user: SessionUser): Promise<Guard> {
  try { const h = await headers(); await accessDenied(user.id, h.get('x-es-path') || '', h.get('x-es-method') || ''); } catch { /* the refusal stands either way */ }
  return deny(403);
}
/** API guard: any signed-in user. `const { user, denied } = await requireUser(); if (denied) return denied;` */
export async function requireUser(): Promise<Guard> {
  const user = await getCurrentUser();
  return user ? { user, denied: null } : deny(401);
}
/** API guard: the owner, or the sales manager on a path his scope allows (manager-scope reports him as admin there). */
export async function requireAdmin(): Promise<Guard> {
  const user = await getCurrentUser();
  if (!user) return deny(401);
  return user.role === 'admin' ? { user, denied: null } : refuse(user);
}
/** API guard: the owner only, never the sales manager. */
export async function requireOwner(): Promise<Guard> {
  const user = await getCurrentUser();
  if (!user) return deny(401);
  return user.role === 'admin' && !user.manager ? { user, denied: null } : refuse(user);
}
