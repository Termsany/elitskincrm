import { createHash, timingSafeEqual } from "node:crypto";

const digest = (s: string) => createHash("sha256").update(s).digest();

/** x-api-key check for /api/shared/* in constant time (hashing first keeps the lengths equal). */
export function sharedKeyOk(req: Request): boolean {
  const key = process.env.SHARED_API_KEY?.trim();
  if (!key) return false;
  return timingSafeEqual(digest(req.headers.get("x-api-key") ?? ""), digest(key));
}
