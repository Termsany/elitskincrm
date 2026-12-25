import { NextResponse } from "next/server";
import { badId, UUID_RE } from "@/lib/ids";
import { requireAdmin } from "@/lib/guard";
import { periodRange } from "@/lib/visit-intel";
import { reportData, buildWorkbook, reportFileName, saveReportToLibrary } from "@/lib/visit-report";

const params = (req: Request) => { const sp = new URL(req.url).searchParams; return { ...periodRange(sp.get("period") || "week", sp.get("from"), sp.get("to")), repId: sp.get("repId") || "" }; };
/** Download the Excel report. */
export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const p = params(req); if (p.repId && !UUID_RE.test(p.repId)) return badId(); const d = await reportData(p.from, p.to, p.repId || undefined);
  const buf = await buildWorkbook(d);
  return new NextResponse(new Uint8Array(buf), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(reportFileName(p.from, p.to, d.repName))}`, "cache-control": "no-store" } });
}
/** Save the Excel report into the document library. */
export async function POST(req: Request) {
  const { user: u, denied } = await requireAdmin();
  if (denied) return denied;
  const p = params(req); if (p.repId && !UUID_RE.test(p.repId)) return badId(); const d = await reportData(p.from, p.to, p.repId || undefined);
  const id = await saveReportToLibrary(u.id, await buildWorkbook(d), reportFileName(p.from, p.to, d.repName), `manual:${p.from}:${p.to}:${p.repId}`);
  return NextResponse.json({ id }, { status: 201 });
}
