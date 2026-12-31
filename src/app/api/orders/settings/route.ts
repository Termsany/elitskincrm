import { requireOwner } from "@/lib/guard";
import { saveSettings } from "@/lib/orders";
import { bodyOf, reply } from "@/lib/orders-http";

/** The owner: {hours, printers}, or {item, shown} for one item of the price list. */
export async function PUT(req: Request) {
  const { user, denied } = await requireOwner(); if (denied) return denied;
  const b = await bodyOf(req);
  return reply(async () => { await saveSettings(user, b); return { ok: true }; });
}
