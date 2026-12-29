import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { remindPrep } from "@/lib/month-prep";

/** The owner or the sales manager reminds the reps who are not ready for the month being prepared. */
export async function POST() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  return NextResponse.json(await remindPrep());
}
