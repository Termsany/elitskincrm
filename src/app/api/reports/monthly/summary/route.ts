import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { riyadhToday } from "@/lib/fmt";
import { AiError, loadAi, streamAnswer } from "@/lib/ai-provider";
import { hitRateLimitDb } from "@/lib/rate-limit";
import { aiContext, MONTHLY_AI_SYSTEM, monthlyReport, parseReportMonth, reportAccess } from "@/lib/monthly-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** «ملخص ذكي» of a monthly rep report: 3–5 lines from the configured AI, only on request. Same access as the report page. */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => null) as { rep?: unknown; month?: unknown } | null;
  const access = reportAccess(user, typeof b?.rep === "string" ? b.rep : null);
  if (!access.ok || !access.repId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const cfg = await loadAi();
  if (!cfg) return NextResponse.json({ error: "لم يُربط الذكاء الاصطناعي بعد" }, { status: 503 });
  const rl = await hitRateLimitDb(`monthly-ai:${user.id}`, 20, 60 * 60 * 1000);
  if (!rl.allowed) return NextResponse.json({ error: "تجاوزت عدد الطلبات المسموح به خلال ساعة — حاول لاحقًا" }, { status: 429 });

  const today = riyadhToday();
  const d = await monthlyReport(access.repId, parseReportMonth(typeof b?.month === "string" ? b.month : "", today), today, { expenses: !user.manager });
  if (!d) return NextResponse.json({ error: "المندوب غير موجود أو غير نشط" }, { status: 404 });
  let text = "";
  try {
    await streamAnswer(cfg, MONTHLY_AI_SYSTEM, `أرقام التقرير (JSON):\n${JSON.stringify(aiContext(d))}`,
      [{ role: "user", content: "اكتب الملخص التنفيذي لهذا التقرير." }], t => { text += t; }, AbortSignal.any([req.signal, AbortSignal.timeout(90_000)]));
  } catch (e) {
    if (!(e instanceof AiError)) console.error("monthly report ai", e);
    return NextResponse.json({ error: e instanceof AiError ? e.message : "تعذر إعداد الملخص" }, { status: 502 });
  }
  text = text.trim().split("\n").map(l => l.replace(/^[\s*#•\-–]+/, "").trim()).filter(Boolean).slice(0, 6).join("\n");
  if (!text) return NextResponse.json({ error: "تعذر إعداد الملخص" }, { status: 502 });
  return NextResponse.json({ text }, { headers: { "cache-control": "no-store" } });
}
