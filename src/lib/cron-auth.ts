import { timingSafeEqual } from "node:crypto";

/** Scheduled-job bearer check (constant time). Fails closed when CRON_SECRET is not configured. */
export function cronAuthorized(request: Request, secret = process.env.CRON_SECRET?.trim()): boolean {
  if (!secret) return false;
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
