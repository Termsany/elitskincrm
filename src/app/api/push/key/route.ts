import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { getVapidKeys } from "@/lib/push";

/** Public VAPID key the browser subscribes with. */
export async function GET() {
  const { denied } = await requireUser();
  if (denied) return denied;
  try { return NextResponse.json({ publicKey: (await getVapidKeys()).publicKey }); }
  catch (e) { console.error("push key", e); return NextResponse.json({ error: "تعذّر تجهيز إشعارات الجوال" }, { status: 500 }); }
}
