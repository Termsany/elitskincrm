import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { forecast, ForecastError, freezeForecast } from "@/lib/forecast";

const allowed = (role: string) => role === "sales_rep" || role === "admin";

/** «التوقعات» of a month: the running estimate, and for the owner and the sales manager the approved forecast against the actual sales. */
export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (!allowed(u.role)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return NextResponse.json(await forecast(u, new URL(req.url).searchParams.get("month") || "", riyadhToday()));
}

/** POST {month, note}: the owner approves the running estimate as the month's forecast. */
export async function POST(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const b = (await req.json().catch(() => null)) as { month?: unknown; note?: unknown } | null;
  try { return NextResponse.json({ ok: true, ...(await freezeForecast(u, String(b?.month || ""), riyadhToday(), b?.note)) }); }
  catch (e) { if (e instanceof ForecastError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
}
