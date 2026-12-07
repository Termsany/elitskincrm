import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { badId, validIds } from "@/lib/ids";
import { doctorCompetitors } from "@/lib/competitors";

/** The competitor products this doctor and his clinic use or tried (latest report each), for the doctor panel. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validIds(await params)) return badId();
  const { user, denied } = await requireUser();
  if (denied) return denied;
  if (user.role !== "admin" && user.role !== "sales_rep") return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  return NextResponse.json({ items: await doctorCompetitors((await params).id, user.role === "sales_rep" ? user.product_ids : null) });
}
