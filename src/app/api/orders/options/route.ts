import { requireUser } from "@/lib/guard";
import { lastPrices, orderClients, people, priceItems, settings, viewerOf } from "@/lib/orders";
import { reply } from "@/lib/orders-http";
import { syncIfStale } from "@/lib/daftra";

/** What the order form and the price list need. ?client=<key>: that customer's last prices. ?all=1: the owner also gets the hidden items and the settings. */
export async function GET(req: Request) {
  const { user, denied } = await requireUser(); if (denied) return denied;
  const sp = new URL(req.url).searchParams, client = sp.get("client");
  return reply(async () => {
    if (client) return { last: await lastPrices(client) };
    void syncIfStale().catch(() => {});
    const set = await settings(), me = viewerOf(user, set), all = sp.get("all") === "1" && me.kind === "owner";
    const [items, clients, staff] = await Promise.all([priceItems(me, all), all ? [] : orderClients(), all ? people() : undefined]);
    return { me, items, clients, ...(all ? { settings: set, people: staff } : {}) };
  });
}
