import { NextResponse } from "next/server";
import { ACCOUNT_MISMATCH, SESSION_MOVED } from "@/lib/idempotency-queue";

/**
 * Work saved on a shared device is sent with the id of the account that saved it (`x-es-account`, lib/offline-sync). When the
 * session now belongs to someone else the write is refused with 409 — never recorded under the wrong rep — and the device
 * keeps the entry for its owner. A request without the header (older builds, other clients) is not affected.
 */
export function accountMismatch(req: Request, userId: string): NextResponse | null {
  const claimed = req.headers.get("x-es-account");
  return claimed && claimed !== userId ? NextResponse.json({ error: SESSION_MOVED, code: ACCOUNT_MISMATCH }, { status: 409 }) : null;
}
