import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { purgeItem, restoreItem } from "@/lib/library-trash";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const { status, ...body } = await restoreItem(u, (await params).id); return NextResponse.json(body, { status });
}
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const { status, ...body } = await purgeItem(u, (await params).id); return NextResponse.json(body, { status });
}
