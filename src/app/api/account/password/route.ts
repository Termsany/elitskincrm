import { NextResponse } from "next/server";
import { currentSessionHash, revokeSessions } from "@/lib/session";
import { requireUser } from "@/lib/guard";
import { query } from "@/lib/db";
import { verifyPassword, hashPassword } from "@/lib/auth";
import { getClientIp } from "@/lib/client-ip";
import { passwordProblem } from "@/lib/password-policy";
import { logSecurity } from "@/lib/security-log";
import { hitRateLimitDb } from "@/lib/rate-limit";
const LIMIT = 5, WINDOW_MS = 15 * 60 * 1000;
export async function POST(req: Request){
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const body = await req.json().catch(()=>null) as Record<string,unknown>|null;
  if (typeof body?.currentPassword !== "string" || typeof body?.newPassword !== "string" || !body.currentPassword || !body.newPassword) return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
  const cur=body.currentPassword, nw=body.newPassword;
  const weak = passwordProblem(nw);
  if (weak) return NextResponse.json({ error: weak }, { status: 400 });
  if (nw.length > 128) return NextResponse.json({ error: "كلمة المرور 128 حرفًا كحد أقصى" }, { status: 400 });
  if (cur.length > 256) return NextResponse.json({ error: "كلمة المرور الحالية غير صحيحة" }, { status: 400 });
  // a stolen session must not be able to guess the current password without limit
  const rl = await hitRateLimitDb(`pwchange:${user.id}`, LIMIT, WINDOW_MS);
  if (!rl.allowed) return NextResponse.json({ error: "محاولات كثيرة، حاول لاحقًا" }, { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } });
  const r = await query("SELECT password_hash FROM users WHERE id=$1", [user.id]);
  const ok = await verifyPassword(cur, r.rows[0].password_hash);
  if (!ok) {
    await logSecurity("password_change_failed", { userId: user.id, actorId: user.id, ip: getClientIp(req) });
    return NextResponse.json({ error: "كلمة المرور الحالية غير صحيحة" }, { status: 400 });
  }
  const h = await hashPassword(nw);
  await query("UPDATE users SET password_hash=$1, password_expires_at=NULL WHERE id=$2", [h, user.id]);
  // sign out every other device; this one stays signed in
  await revokeSessions(user.id, await currentSessionHash());
  await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id) VALUES($1,'password_change','user',$1)", [user.id]);
  return NextResponse.json({ ok: true });
}
