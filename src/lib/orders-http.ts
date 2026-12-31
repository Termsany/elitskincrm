import { NextResponse } from "next/server";
import { OrderError } from "@/lib/orders";

/** Runs an orders handler: a rule that was broken answers with its own Arabic message, anything else is a real error. */
export async function reply(fn: () => Promise<unknown>) {
  try { return NextResponse.json(await fn()); }
  catch (e) {
    if (e instanceof OrderError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("orders", e);
    return NextResponse.json({ error: "تعذر الحفظ، حاول مرة أخرى" }, { status: 500 });
  }
}
export const bodyOf = async (req: Request) => { const b = await req.json().catch(() => null); return b && typeof b === "object" && !Array.isArray(b) ? b as Record<string, unknown> : {}; };
