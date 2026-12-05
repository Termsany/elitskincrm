import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { listTrash, TRASH_DAYS } from "@/lib/library-trash";

export async function GET() {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  return NextResponse.json({ items: await listTrash(u), days: TRASH_DAYS });
}
