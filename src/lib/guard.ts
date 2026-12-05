import { NextResponse } from 'next/server';
import { getCurrentUser, type SessionUser } from '@/lib/session';

type Guard = { user: SessionUser; denied: null } | { user: null; denied: NextResponse };
const deny = (status: 401 | 403): Guard => ({ user: null, denied: NextResponse.json({ error: status === 401 ? 'غير مسجل الدخول' : 'غير مسموح' }, { status }) });
/** API guard: any signed-in user. `const { user, denied } = await requireUser(); if (denied) return denied;` */
export async function requireUser(): Promise<Guard> {
  const user = await getCurrentUser();
  return user ? { user, denied: null } : deny(401);
}
/** API guard: the owner, or the sales manager on a path his scope allows (manager-scope reports him as admin there). */
export async function requireAdmin(): Promise<Guard> {
  const user = await getCurrentUser();
  if (!user) return deny(401);
  return user.role === 'admin' ? { user, denied: null } : deny(403);
}
/** API guard: the owner only, never the sales manager. */
export async function requireOwner(): Promise<Guard> {
  const user = await getCurrentUser();
  if (!user) return deny(401);
  return user.role === 'admin' && !user.manager ? { user, denied: null } : deny(403);
}
