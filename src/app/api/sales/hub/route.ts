import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { salesHub } from "@/lib/sales-hub";
import { UUID_RE, riyadhToday } from "@/lib/fmt";

export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams;
  const nowYear = Number(riyadhToday().slice(0, 4));
  const y = Number(sp.get("year")); const year = y >= 2020 && y <= nowYear + 1 ? y : nowYear;
  const rep = sp.get("repId");
  return NextResponse.json(await salesHub(u, year, rep && UUID_RE.test(rep) ? rep : null));
}
