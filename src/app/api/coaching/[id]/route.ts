import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { badId, validIds } from "@/lib/ids";
import { actionSchema, rideSaveSchema, viewerOf } from "@/lib/coaching-core";
import { CoachingError, acknowledgeRide, addRideAction, deleteRide, rideDetail, saveRide, shareRide } from "@/lib/coaching";

/**
 * One coaching ride. GET: as the viewer may see it · PATCH: the coach saves it · DELETE: the coach drops his draft.
 * POST {action:"share"} the coach shares the draft · {action:"add_action", title, due} one more agreed action on a shared ride
 * · {action:"ack"} the rep confirms he read it.
 */
type P = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function viewer(p: P) {
  if (!validIds(await p.params)) return { res: badId() } as const;
  const { user, denied } = await requireUser();
  if (denied) return { res: denied } as const;
  const v = viewerOf(user);
  return v ? { v, id: (await p.params).id } as const : { res: bad("غير مسموح", 403) } as const;
}
async function run(fn: () => Promise<unknown>) {
  try { await fn(); return NextResponse.json({ ok: true }); }
  catch (e) { if (e instanceof CoachingError) return bad(e.message, e.status); throw e; }
}

export async function GET(_req: Request, p: P) {
  const x = await viewer(p); if ("res" in x) return x.res;
  const d = await rideDetail(x.id, x.v);
  return d ? NextResponse.json(d) : bad("غير موجود", 404);
}

export async function PATCH(req: Request, p: P) {
  const x = await viewer(p); if ("res" in x) return x.res;
  const parsed = rideSaveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message || "بيانات غير صالحة");
  return run(() => saveRide(x.id, x.v, parsed.data));
}

export async function POST(req: Request, p: P) {
  const x = await viewer(p); if ("res" in x) return x.res;
  const b = await req.json().catch(() => null) as { action?: unknown } | null;
  if (b?.action === "share") return run(() => shareRide(x.id, x.v));
  if (b?.action === "ack") return run(() => acknowledgeRide(x.id, x.v));
  if (b?.action === "add_action") {
    const a = actionSchema.safeParse(b);
    return a.success ? run(() => addRideAction(x.id, x.v, a.data)) : bad(a.error.issues[0]?.message || "بيانات غير صالحة");
  }
  return bad("طلب غير صحيح");
}

export async function DELETE(_req: Request, p: P) {
  const x = await viewer(p); if ("res" in x) return x.res;
  return run(() => deleteRide(x.id, x.v));
}
