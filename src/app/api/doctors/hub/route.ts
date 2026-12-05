import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { hubDoctors } from "@/lib/doctors-hub";
import { UUID_RE } from "@/lib/fmt";

export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams;
  const days = [30, 90, 180, 365].includes(Number(sp.get("days"))) ? Number(sp.get("days")) : 90;
  const rep = sp.get("repId");
  return NextResponse.json({ days, doctors: await hubDoctors(u, days, rep && UUID_RE.test(rep) ? rep : null) });
}
