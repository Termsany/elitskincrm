import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { query } from "@/lib/db";
import { hashSessionToken } from "@/lib/auth";
import { pushUnsubscribeSchema } from "@/lib/push";

/** Ends the session; with `endpoint` (this device's push subscription) the device stops getting this user's notifications. */
export async function POST(req: Request) {
  const token = (await cookies()).get("elite_session")?.value;
  if (token) {
    const device = pushUnsubscribeSchema.safeParse(await req.json().catch(() => null));
    const hash = hashSessionToken(token);
    if (device.success) await query("DELETE FROM push_subscriptions ps USING sessions s WHERE s.token_hash=$1 AND ps.user_id=s.user_id AND ps.endpoint=$2", [hash, device.data.endpoint]);
    await query("DELETE FROM sessions WHERE token_hash=$1", [hash]);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set("elite_session", "", { path: "/", maxAge: 0 });
  return res;
}
