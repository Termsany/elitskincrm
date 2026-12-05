import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/guard";
import { periodRange, UUID_RE } from "@/lib/visit-intel";
import { repDayData } from "@/lib/visit-report";
import { rangePdf, repDayPdf } from "@/lib/visit-daily-report";

const pdf = (buf: Buffer, name: string) => new NextResponse(new Uint8Array(buf), { headers: {
  "content-type": "application/pdf", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "cache-control": "no-store" } });

/**
 * The visits report as a PDF file (the owner only: the same reports land in his library).
 * One rep on one day → the rep-day report; any other choice → the summary report of the period.
 */
export async function GET(req: Request) {
  const { denied } = await requireOwner();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams;
  const { from, to } = periodRange(sp.get("period") || "week", sp.get("from"), sp.get("to"));
  const repId = UUID_RE.test(sp.get("repId") || "") ? sp.get("repId")! : "";
  try {
    if (repId && from === to) {
      const d = await repDayData(from, repId);
      if (!d) return NextResponse.json({ error: "المندوب غير موجود" }, { status: 404 });
      return pdf(await repDayPdf(d), `تقرير يوم ${from} - ${d.rep.name}.pdf`);
    }
    const { buf, repName } = await rangePdf(from, to, repId || undefined);
    return pdf(buf, `تقرير الزيارات ${from === to ? from : `${from} إلى ${to}`}${repName ? ` - ${repName}` : ""}.pdf`);
  } catch (e) {
    console.error("visits pdf", e);
    return NextResponse.json({ error: "تعذّر إنشاء ملف PDF" }, { status: 500 });
  }
}
