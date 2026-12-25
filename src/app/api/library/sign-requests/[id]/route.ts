import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { decideSignRequest } from "@/lib/sign-requests";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const b = (await req.json().catch(() => null) ?? {}) as { action?: string; note?: string };
  const { status, ...body } = await decideSignRequest(u, (await params).id, String(b.action || ""), String(b.note || ""));
  return NextResponse.json(body, { status });
}
