import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { UUID_RE } from "@/lib/ids";
import { custodyOf } from "@/lib/custody";

/** The rep reads his own custody; the owner reads any rep's (?repId=). The sales manager never (manager-scope). */
export async function GET(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const owner = user.role === "admin" && !user.manager;
  if (user.role !== "sales_rep" && !owner) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const repId = owner ? new URL(req.url).searchParams.get("repId") || "" : user.id;
  if (!UUID_RE.test(repId)) return NextResponse.json({ error: "مندوب غير صحيح" }, { status: 400 });
  try { return NextResponse.json(await custodyOf(repId)); }
  catch (e) { console.error("custody", e); return NextResponse.json({ error: "تعذر تحميل العهدة" }, { status: 500 }); }
}
