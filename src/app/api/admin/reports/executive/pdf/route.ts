import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { execFileName, execPdf, MONTH_RE } from "@/lib/exec-report";

/** The executive report of a closed month as a PDF download (the owner only; nothing is saved). */
export async function GET(req: Request) {
  const { denied } = await requireOwner();
  if (denied) return denied;
  const today = riyadhToday(), month = new URL(req.url).searchParams.get("month") || "";
  if (!MONTH_RE.test(month) || month >= today.slice(0, 7)) return NextResponse.json({ error: "اختر شهرًا مكتملًا" }, { status: 400 });
  try {
    const { buf } = await execPdf(month, today);
    return new NextResponse(new Uint8Array(buf), { headers: {
      "content-type": "application/pdf", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(execFileName(month))}`, "cache-control": "no-store" } });
  } catch (e) {
    console.error("executive report pdf", e);
    return NextResponse.json({ error: "تعذّر إنشاء ملف PDF" }, { status: 500 });
  }
}
