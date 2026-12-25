import { NextResponse } from "next/server";
import { randomInt } from "node:crypto";
import { query } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { hashPassword } from "@/lib/auth";
import { logSecurity } from "@/lib/security-log";
import { UUID_RE } from "@/lib/fmt";

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const newPassword = () => Array.from({ length: 12 }, () => CHARS[randomInt(CHARS.length)]).join("");

export async function GET() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const r = await query(`SELECT r.id, r.requested_at, u.name, u.email, u.role::text role FROM password_reset_requests r JOIN users u ON u.id=r.user_id WHERE r.handled_at IS NULL AND r.requested_at > now() - interval '7 days' ORDER BY r.requested_at`);
  return NextResponse.json({ requests: r.rows });
}

/** A request is good for 7 days. { id, action: "reset" } sets a temporary password (returned once, to be used within 24 hours) and ends that user's sessions; { id, action: "dismiss" } just closes the request. */
export async function POST(req: Request) {
  const { user, denied } = await requireAdmin();
  if (denied) return denied;
  const body = await req.json().catch(() => null) as { id?: string; action?: string } | null;
  const id = String(body?.id || "");
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "معرّف غير صحيح" }, { status: 400 });
  const r = await query<{ user_id: string; name: string }>("SELECT r.user_id, u.name FROM password_reset_requests r JOIN users u ON u.id=r.user_id WHERE r.id=$1 AND r.handled_at IS NULL AND r.requested_at > now() - interval '7 days'", [id]);
  const row = r.rows[0];
  if (!row) return NextResponse.json({ error: "أُغلق الطلب مسبقًا أو انتهت صلاحيته" }, { status: 404 });
  if (body?.action === "dismiss") {
    await query("UPDATE password_reset_requests SET handled_at=now(), handled_by=$2, outcome='dismissed' WHERE id=$1", [id, user.id]);
    return NextResponse.json({ ok: true });
  }
  if (body?.action !== "reset") return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 });
  const password = newPassword();
  const hash = await hashPassword(password);
  await query("UPDATE users SET password_hash=$1, password_expires_at=now() + interval '24 hours' WHERE id=$2", [hash, row.user_id]);
  await query("DELETE FROM sessions WHERE user_id=$1", [row.user_id]);
  await query("UPDATE password_reset_requests SET handled_at=now(), handled_by=$2, outcome='reset' WHERE id=$1", [id, user.id]);
  await logSecurity("password_reset", { userId: row.user_id, actorId: user.id, name: row.name });
  return NextResponse.json({ ok: true, password });
}
