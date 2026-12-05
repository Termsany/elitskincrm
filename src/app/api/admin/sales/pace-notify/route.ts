import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { UUID_RE } from "@/lib/fmt";
import { notify } from "@/lib/notifications/notify";

/** Admin sends a pace plan to a rep's bell. */
export async function POST(req: Request) {
  const u = await getCurrentUser(); if (!u || u.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const b = await req.json().catch(() => null) as { rep_id?: string; message?: string } | null;
  const id = String(b?.rep_id || ""); const msg = String(b?.message || "").trim();
  if (!UUID_RE.test(id) || msg.length < 10 || msg.length > 1000) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  const ok = (await query("SELECT 1 FROM users WHERE id=$1 AND role='sales_rep' AND active", [id])).rowCount;
  if (!ok) return NextResponse.json({ error: "مندوب غير صحيح" }, { status: 400 });
  await notify({ kind: "sales_pace", to: id, message: msg, url: "/sales" });
  return NextResponse.json({ ok: true });
}
