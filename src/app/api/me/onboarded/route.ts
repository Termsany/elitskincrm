import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { query } from "@/lib/db";

/** The rep finished (or skipped) the first-login tour; DELETE shows it again. */
export async function POST() {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  await query("UPDATE users SET onboarded_at=COALESCE(onboarded_at, now()) WHERE id=$1", [u.id]);
  return NextResponse.json({ ok: true });
}
