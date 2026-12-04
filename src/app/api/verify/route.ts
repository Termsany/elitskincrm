import { NextResponse } from "next/server";
import { verify } from "@/lib/verify";
import { getClientIp } from "@/lib/client-ip";
import { hitRateLimitDb } from "@/lib/rate-limit";

export async function GET(req: Request) {
  // shared across instances and keyed by the proxy-set client IP (not the client-controlled first X-Forwarded-For hop)
  const rl = await hitRateLimitDb(`verify:ip:${getClientIp(req)}`, 30, 60_000);
  if (!rl.allowed) return NextResponse.json({ error: "محاولات كثيرة — حاول بعد دقيقة" }, { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } });
  const sp = new URL(req.url).searchParams;
  const r = await verify(String(sp.get("ref") || "").slice(0, 20), String(sp.get("hash") || "").slice(0, 64));
  return NextResponse.json(r, { headers: { "cache-control": "no-store" } });
}
