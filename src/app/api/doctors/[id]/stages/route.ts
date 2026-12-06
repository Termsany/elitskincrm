import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { UUID_RE } from "@/lib/ids";
import { riyadhToday } from "@/lib/riyadh-day";
import { doctorStages } from "@/lib/doctor-stages";

/** The doctor's stage with each product (lib/doctor-stage-core). A rep: his own products; the owner and the sales manager: all. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role !== "admin" && u.role !== "sales_rep") return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const { id } = await params; if (!UUID_RE.test(id)) return NextResponse.json({ error: "طبيب غير صحيح" }, { status: 400 });
  return NextResponse.json(await doctorStages(id, riyadhToday(), u.role === "admin" ? null : u.id));
}
