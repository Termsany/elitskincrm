import { requireUser } from "@/lib/guard";
import { addClient } from "@/lib/orders";
import { bodyOf, reply } from "@/lib/orders-http";

/** A new customer typed by a rep. Kept here until the owner adds him in Daftra; Daftra itself is never written to. */
export async function POST(req: Request) {
  const { user, denied } = await requireUser(); if (denied) return denied;
  const b = await bodyOf(req);
  return reply(() => addClient(user, b));
}
