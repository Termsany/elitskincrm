import { requireUser } from "@/lib/guard";
import { moveOrder } from "@/lib/orders";
import { bodyOf, reply } from "@/lib/orders-http";

/** Moves an order one step: {action, stage: the step the screen showed, …}. Who may do it is decided in lib/orders-core `allowed`. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, denied } = await requireUser(); if (denied) return denied;
  const { id } = await params, b = await bodyOf(req);
  return reply(() => moveOrder(user, id, b));
}
