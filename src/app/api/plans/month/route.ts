import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { PrepError, prepView, saveOutlook } from "@/lib/month-prep";

export const dynamic = "force-dynamic";

/** «تجهيز الشهر» (?month=YYYY-MM): a rep gets his own, the owner and the sales manager the whole team. `?brief=1`: the counts alone, for the home. */
export async function GET(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams, admin = user.role === "admin";
  if (!admin && user.role !== "sales_rep") return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const v = await prepView(sp.get("month"), admin ? null : user.id);
  const headers = { "cache-control": "private, no-store" };
  if (sp.get("brief")) return NextResponse.json({ month: v.month, season: v.season, reps: v.reps.length, ready: v.reps.filter(r => !r.missing.length).length }, { headers });
  return NextResponse.json(v, { headers });
}

/** The rep sends his outlook. The owner and the manager read it; they do not write it for him. */
export async function POST(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (user.role !== "sales_rep") return NextResponse.json({ error: "التوقع يكتبه المندوب" }, { status: 403 });
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  try { await saveOutlook(user.id, b); return NextResponse.json({ ok: true }); }
  catch (e) {
    if (e instanceof PrepError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("month outlook", e); return NextResponse.json({ error: "تعذر حفظ التوقع" }, { status: 500 });
  }
}
