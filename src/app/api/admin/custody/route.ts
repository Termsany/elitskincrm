import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { custodyOverview, CustodyError, recordCustody } from "@/lib/custody";

/** Owner: every rep's custody balances. */
export async function GET() {
  const { denied } = await requireOwner();
  if (denied) return denied;
  try { return NextResponse.json({ reps: await custodyOverview() }); }
  catch (e) { console.error("custody overview", e); return NextResponse.json({ error: "تعذر تحميل العهد" }, { status: 500 }); }
}

/** Owner records one custody action (multipart: the fields, and an optional receipt in `file`). See recordCustody. */
export async function POST(req: Request) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  const input: Record<string, unknown> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") input[k] = v;
  const f = form.get("file");
  const file = f instanceof File && f.size > 0 ? { name: f.name, bytes: Buffer.from(await f.arrayBuffer()) } : null;
  try { return NextResponse.json(await recordCustody(user.id, input, file), { status: 201 }); }
  catch (e) {
    if (e instanceof CustodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("custody record", e); return NextResponse.json({ error: "تعذر حفظ الحركة" }, { status: 500 });
  }
}
