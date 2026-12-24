import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { execFileName, execPdf, MONTH_RE } from "@/lib/exec-report";

/** The executive report of a closed month as a PDF download (the owner only; nothing is saved). */
export async function GET(req: Request) {
  const { denied } = await requireOwner();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams, today = riyadhToday(), month = sp.get("month") || "";
  // ?version=N reads the report kept with that closed version of the month, also after the month was reopened
  const version = sp.get("version") ? Number(sp.get("version")) : undefined;
  if (version !== undefined && (!Number.isInteger(version) || version < 1)) return NextResponse.json({ error: "إصدار غير صحيح" }, { status: 400 });
  if (!MONTH_RE.test(month) || month >= today.slice(0, 7)) return NextResponse.json({ error: "اختر شهرًا مكتملًا" }, { status: 400 });
  try {
    const { buf, final, version: v } = await execPdf(month, today, new Date(), version);
    return new NextResponse(new Uint8Array(buf), { headers: {
      "content-type": "application/pdf", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(final ? execFileName(month).replace(/\.pdf$/, ` - نهائي إصدار ${v}.pdf`) : execFileName(month).replace(/\.pdf$/, " - أولي.pdf"))}`, "cache-control": "no-store" } });
  } catch (e) {
    console.error("executive report pdf", e);
    return NextResponse.json({ error: "تعذّر إنشاء ملف PDF" }, { status: 500 });
  }
}
