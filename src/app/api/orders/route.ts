import { requireUser } from "@/lib/guard";
import { createOrder, OrderError, ordersFor } from "@/lib/orders";
import { bodyOf, reply } from "@/lib/orders-http";

/** Every open order and the recent closed ones: all users see all of them, the stock figures go to the owner only. */
export async function GET() {
  const { user, denied } = await requireUser(); if (denied) return denied;
  return reply(() => ordersFor(user));
}
/** A rep (or the owner, for a sale of his own) enters an order: {client, lines:[{product_id, quantity, price}], reason, client_key}. */
export async function POST(req: Request) {
  const { user, denied } = await requireUser(); if (denied) return denied;
  const b = await bodyOf(req);
  return reply(async () => { if (user.manager || user.role === "sales_manager") throw new OrderError("المدير يوافق على الأوردرات ولا يدخلها", 403); return createOrder(user, b); });
}
