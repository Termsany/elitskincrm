import { NextResponse } from "next/server";
import { requireOwner, requireUser } from "@/lib/guard";
import { addFocus, focusList, removeFocus, setEvery } from "@/lib/focus";
import { DEFAULT_EVERY } from "@/lib/focus-core";
import { riyadhToday } from "@/lib/visit-intel";
import { UUID_RE } from "@/lib/fmt";

const bad = () => NextResponse.json({ error: "قيمة غير صحيحة" }, { status: 400 });
const everyOk = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 90;

/** «أطباء التركيز»: everyone signed in reads the list; only the owner changes it. */
export async function GET() {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const rep = user.role === "sales_rep" ? user.id : null;
  return NextResponse.json({ doctors: await focusList(riyadhToday(), rep) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  const ids: unknown = body?.doctorIds, every = body?.everyDays ?? DEFAULT_EVERY;
  if (!Array.isArray(ids) || !ids.length || ids.length > 2000 || !ids.every(i => typeof i === "string" && UUID_RE.test(i)) || !everyOk(every)) return bad();
  return NextResponse.json({ ok: true, added: await addFocus(ids as string[], every, user.id, riyadhToday()) });
}

export async function PATCH(req: Request) {
  const { denied } = await requireOwner();
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  if (typeof body?.doctorId !== "string" || !UUID_RE.test(body.doctorId) || !everyOk(body.everyDays)) return bad();
  return await setEvery(body.doctorId, body.everyDays) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "الطبيب ليس في القائمة" }, { status: 404 });
}

export async function DELETE(req: Request) {
  const { denied } = await requireOwner();
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("doctorId") || "";
  if (!UUID_RE.test(id)) return bad();
  return await removeFocus(id, riyadhToday()) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "الطبيب ليس في القائمة" }, { status: 404 });
}
